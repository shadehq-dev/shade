import { eq } from 'drizzle-orm'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { can, isForbiddenToAutomation, isForbiddenToPlugins } from '../../../../kernel/permissions.ts'
import { readTarHeader, TAR_BLOCK } from '../../../../kernel/tar.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { isMcpForbidden } from '../../../../features/ai/server/mcp/tools.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { runBackup } from '../../../../features/backups/server/backup.ts'
import { BACKUP_DOWNLOADS_PER_DAY, backupDownloadFactors, confirmBackupDownload, listDownloadableBackups, startBackupDownload } from '../../../../features/backups/server/download.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { providerSettings } from '../../../../features/providers/server/providers.sql.ts'
import { writeProviderSettings } from '../../../../features/providers/server/settings.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { isAssignable } from '../../../../features/team/shared/roles.ts'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { confirmTwoFactor, createTeamMember, signIn, startTwoFactor } from '../../../../features/team/server/team.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { chunks, fakeTarget, rowsDump, stampedMigrations } from '../../../testing/backups.ts'
import { cookiesOf, totp } from '../../../testing/team-auth.ts'

/*
 * Downloading a backup from the admin (decision 0003 point 10): admins only, after signing in again with the password and a
 * second factor; a ticket for one backup, one session, five minutes, used once; the `.tar` streamed from the bucket with
 * every part checked; audited with the IP as a keyed hash; one at a time and five a day. Real team sign-in and codes.
 */

const PASSWORD = 'a long enough password'

/** Email set up to a host that does not exist (the contexts below send through `mail`, so nothing leaves). */
const setUpEmail = (db: ServiceContext['db'], ctx: ServiceContext) =>
  db.transaction(tx => writeProviderSettings(tx, ctx, 'email', { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }, { smtpPassword: 'geheim123' }))

/** The files of a tar, by name. */
async function untar(body: AsyncIterable<Uint8Array>): Promise<Record<string, Buffer>> {
  const parts: Buffer[] = []
  for await (const chunk of body) parts.push(Buffer.from(chunk))
  const archive = Buffer.concat(parts)
  const files: Record<string, Buffer> = {}
  let at = 0
  for (;;) {
    const header = readTarHeader(archive.subarray(at, at + TAR_BLOCK))
    if (!header) break
    at += TAR_BLOCK
    files[header.name] = archive.subarray(at, at + header.size)
    at += Math.ceil(header.size / TAR_BLOCK) * TAR_BLOCK
  }
  return files
}

describe.skipIf(!TEST_DATABASE_URL)('downloading a backup (decision 0003 point 10)', () => {
  let test: TestDatabase
  let auth: TeamAuth
  let ports: ReturnType<typeof memoryCoordination>
  let clock: ReturnType<typeof manualClock>
  let ann: TeamMember
  let annCookie: Headers
  let annApp: { totpURI: string }
  let bucket: ReturnType<typeof fakeTarget>
  /** What was emailed: the admins are told of every download. */
  let sent: { to: string[], subject: string, text: string }[] = []
  const key = randomBytes(32)
  const vault = createVault('v'.repeat(32))

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    cache: ports.cache,
    messages: ports.messages,
    counters: ports.counters,
    leases: ports.leases,
    vault,
    mail: { send: async (message) => {
      sent.push(message)
      return {}
    } }
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const as = (member: TeamMember) => context({ id: member.id, role: member.role, name: member.name })
  const source = () => ({ target: bucket.target, key })
  let step = 0
  const code = () => totp(annApp.totpURI, Date.now() + 30_000 * (step++ % 2))
  const signInAs = async (email: string) => cookiesOf((await signIn(context(null), auth, { email, password: PASSWORD }, new Headers())).headers)
  const identity = (cookie: Headers) => ({ auth, headers: cookie })

  async function backUp(at: string) {
    return runBackup(system(), {
      db: test.db, target: bucket.target, key, keep: { daily: 7, weekly: 4, monthly: 6 }, dump: () => rowsDump(test.db), mediaDriver: 'local', media: () => chunks('tar bytes'), migrations: stampedMigrations, now: () => new Date(at)
    })
  }
  const ticketFor = async (id: string) => (await confirmBackupDownload(as(ann), identity(annCookie), source(), id, { password: PASSWORD, code: code() })).ticket
  const download = async (id: string, ticket: string) => startBackupDownload(as(ann), identity(annCookie), source(), id, { ticket }, { ip: '203.0.113.7' })

  beforeEach(async () => {
    test = await createTestDatabase()
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
    clock = manualClock(Date.now())
    ports = memoryCoordination(clock)
    bucket = fakeTarget()
    sent = []
    await setUpEmail(test.db, system())
    ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
    const cookie = await signInAs('ann@example.com')
    const setup = await startTwoFactor(as(ann), auth, { password: PASSWORD }, cookie)
    const confirmed = await confirmTwoFactor(as(ann), auth, { code: totp(setup.totpURI) }, cookie)
    annCookie = confirmed.headers.getSetCookie().length ? cookiesOf(confirmed.headers) : cookie
    annApp = setup
  })
  afterEach(async () => {
    await test.drop()
  })

  it('stays with the admin role: never a custom role\'s, a plugin\'s, an automation token\'s or MCP\'s', async () => {
    expect(can({ role: 'admin' }, 'backups.download')).toBe(true)
    expect(can({ role: 'editor' }, 'backups.download')).toBe(false)
    expect(isAssignable('backups.download')).toBe(false)
    expect(isForbiddenToPlugins('backups.download')).toBe(true)
    expect(isForbiddenToAutomation('backups.download')).toBe(true)
    expect(isMcpForbidden('backups.download')).toBe(true)
    const editor = await createTeamMember(system(), { email: 'ed@example.com', name: 'Ed', role: 'editor', password: PASSWORD })
    await expect(listDownloadableBackups(as(editor), source())).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('lists the good backups in the bucket, and asks for a second factor that is set up', async () => {
    const first = await backUp('2026-11-10T03:00:00Z')
    const second = await backUp('2026-11-11T03:00:00Z')
    const listed = await listDownloadableBackups(as(ann), source())
    expect(listed.map(backup => backup.id)).toEqual([second.id, first.id])
    expect(listed[0]!.bytes).toBeGreaterThan(second.parts.reduce((total, part) => total + part.bytes, 0))
    expect(await backupDownloadFactors(as(ann))).toEqual({ twoFactor: true, passkey: false, email: true })

    const bob = await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    const bobCookie = await signInAs('bob@example.com')
    await expect(confirmBackupDownload(as(bob), identity(bobCookie), source(), first.id, { password: PASSWORD, code: '123456' })).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'backups.errors.needsSecondFactor' })
    await expect(confirmBackupDownload(as(ann), identity(annCookie), source(), first.id, { password: 'wrong password', code: code() })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(confirmBackupDownload(as(ann), identity(annCookie), source(), 'backup-20200101T000000Z', { password: PASSWORD, code: code() })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('streams the backup as it is in the bucket, with a README and no key, audited with the IP hashed', async () => {
    const manifest = await backUp('2026-11-11T03:00:00Z')
    const ticket = await ticketFor(manifest.id)
    const started = await download(manifest.id, ticket)
    expect(started.filename).toBe(`${manifest.id}.tar`)
    const chunksOut: Uint8Array[] = []
    for await (const chunk of started.body) chunksOut.push(chunk)
    expect(chunksOut.reduce((total, chunk) => total + chunk.length, 0)).toBe(started.bytes)
    const files = await untar((async function* () {
      yield* chunksOut
    })())
    expect(Object.keys(files).sort()).toEqual(['README.md', `${manifest.id}/manifest.json.enc`, ...manifest.parts.map(part => `${manifest.id}/${part.object}`)].sort())
    for (const name of Object.keys(files).filter(name => name !== 'README.md')) expect(files[name]!.equals(Buffer.from(bucket.objects.get(name)!)), name).toBe(true)
    const readme = files['README.md']!.toString()
    expect(readme).toContain(`restore --from ${manifest.id}.tar`)
    expect(readme).not.toContain(key.toString('base64'))

    const entries = await listAudit(system(), { action: 'backups.download' })
    expect(entries.items).toMatchObject([{ targetId: manifest.id, actorName: 'Ann', meta: { bytes: started.bytes, ipHash: vault.hash('203.0.113.7') } }])
    expect(JSON.stringify(entries.items)).not.toContain('203.0.113.7')

    // The ticket is used up.
    await expect(download(manifest.id, ticket)).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'backups.errors.confirmationLapsed' })
  })

  it('tells the admins in the wording an admin edited, in the language of each, else the default (decision 0010 point 30)', async () => {
    await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    await test.db.update(tables.teamMembers).set({ locale: 'en' }).where(eq(tables.teamMembers.email, 'bob@example.com'))
    await test.db.update(tables.teamMembers).set({ locale: 'nl' }).where(eq(tables.teamMembers.email, 'ann@example.com'))
    await test.db.insert(tables.emailTemplates).values({ template: 'alerts.backup-downloaded', language: 'nl', subject: 'Back-up {backup} door {who}', body: '{who} nam {backup} mee ({takenAt}).' })
    const manifest = await backUp('2026-11-11T03:00:00Z')
    await download(manifest.id, await ticketFor(manifest.id))
    expect(sent.find(message => message.to.includes('ann@example.com'))).toMatchObject({ subject: `Back-up ${manifest.id} door Ann`, text: `Ann nam ${manifest.id} mee (${manifest.createdAt}).` })
    expect(sent.find(message => message.to.includes('bob@example.com'))!.subject).toBe('My site: a backup was downloaded')
  })

  it('takes a ticket only for its backup, and ends the stream with an error when a part does not match its manifest', async () => {
    const older = await backUp('2026-11-10T03:00:00Z')
    const manifest = await backUp('2026-11-11T03:00:00Z')
    await expect(download(older.id, await ticketFor(manifest.id))).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const part = `${manifest.id}/${manifest.parts[0]!.object}`
    const changed = Buffer.from(bucket.objects.get(part)!)
    changed[10] = changed[10]! ^ 1
    bucket.objects.set(part, changed)
    const started = await download(manifest.id, await ticketFor(manifest.id))
    await expect(untar(started.body)).rejects.toThrow('does not match its manifest')
  })

  it('refuses until email is set up, so every admin is always told', async () => {
    const manifest = await backUp('2026-11-11T03:00:00Z')
    const ticket = await ticketFor(manifest.id)
    await test.db.delete(providerSettings)
    expect(await backupDownloadFactors(as(ann))).toEqual({ twoFactor: true, passkey: false, email: false })
    const refused = { code: 'CONFLICT', key: 'backups.errors.emailNotSetUp' }
    await expect(confirmBackupDownload(as(ann), identity(annCookie), source(), manifest.id, { password: PASSWORD, code: code() })).rejects.toMatchObject(refused)
    await expect(download(manifest.id, ticket)).rejects.toMatchObject(refused)
  })

  it('runs one download at a time, gives the lease back when a stream ends, and allows five a day', async () => {
    const manifest = await backUp('2026-11-11T03:00:00Z')
    // Signing in again is limited too (5 tries in 15 minutes): each ticket here comes 16 minutes after the one before.
    const ticketFor = async (id: string) => {
      await clock.advance(16 * 60_000)
      return (await confirmBackupDownload(as(ann), identity(annCookie), source(), id, { password: PASSWORD, code: code() })).ticket
    }
    const first = await download(manifest.id, await ticketFor(manifest.id))
    await expect(download(manifest.id, await ticketFor(manifest.id))).rejects.toMatchObject({ code: 'CONFLICT', key: 'backups.errors.downloadRunning' })
    await untar(first.body)
    for (let i = 1; i < BACKUP_DOWNLOADS_PER_DAY; i++) await untar((await download(manifest.id, await ticketFor(manifest.id))).body)
    await expect(download(manifest.id, await ticketFor(manifest.id))).rejects.toMatchObject({ code: 'RATE_LIMITED', key: 'backups.errors.downloadsPerDay' })
  })
})
