import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { builtinCollections, clearCollections, registerCollectionActions, registerCollections, resetPermissions } from '../../../../plugin-sdk/testing.ts'
import { withDb, type ServiceContext } from '../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { can, mayHold } from '../../../../kernel/permissions.ts'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { readTarHeader, TAR_BLOCK } from '../../../../kernel/tar.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import * as tables from '../../../../exports/tables.ts'
import { isMcpForbidden } from '../../../../features/ai/server/mcp/tools.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import '../../../../features/email/server/email.ts'
import { createEntry, publishEntry, saveEntry } from '../../../../features/entries/server/index.ts'
import { formSubmissions } from '../../../../features/forms/server/forms.sql.ts'
import { exportFormSubmissions } from '../../../../features/forms/server/forms.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { uploadMedia } from '../../../../features/media/server/media.ts'
import type { ExportedPlugin } from '../../../../features/plugin-manager/server/export-data.ts'
import { writeProviderSettings } from '../../../../features/providers/server/settings.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { isAssignable } from '../../../../features/team/shared/roles.ts'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { confirmTwoFactor, createApiToken, createTeamMember, signIn, startTwoFactor } from '../../../../features/team/server/team.ts'
import { users } from '../../../../features/users/server/users.sql.ts'
import type { InstanceExportManifest } from '../../../../features/instance-export/shared/instance-export.ts'
import { instanceDataProducer } from '../../../../features/instance-export/server/export.ts'
import { confirmTakeData, startTakeData, TAKE_DATA_PER_DAY, takeDataFactors } from '../../../../features/team/server/take-data.ts'
import { mediaFileName, pluginPathProblem, writeExport } from '../../../../features/instance-export/server/layout.ts'
import { measure, streamExport } from '../../../../features/instance-export/server/stream.ts'
import { cookiesOf, totp } from '../../../testing/team-auth.ts'

/*
 * Exporting an instance (decision 0003 point 11, Part 1): admins only, after signing in again with the password and a second
 * factor; a ticket for one session, five minutes, used once; the instance read in one snapshot, measured, then streamed
 * as a `.tar` whose every file matches `manifest.json`; never a secret; audited with the IP only hashed; one at a time
 * and five a day. Real team sign-in and codes.
 */

const PASSWORD = 'a long enough password'
const PROVIDER_SECRET = 'smtp-password-that-must-stay-home'

/** Email set up to a host that does not exist (the contexts below send through `mail`, so nothing leaves). */
const setUpEmail = (db: ServiceContext['db'], ctx: ServiceContext) =>
  db.transaction(tx => writeProviderSettings(tx, ctx, 'email', { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }, { smtpPassword: PROVIDER_SECRET }))

/** Every file of a tar, by name. */
function untar(tar: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  for (let at = 0; at + TAR_BLOCK <= tar.length;) {
    const header = readTarHeader(tar.subarray(at, at + TAR_BLOCK))
    if (!header) break
    at += TAR_BLOCK
    files.set(header.name, tar.subarray(at, at + header.size))
    at += Math.ceil(header.size / TAR_BLOCK) * TAR_BLOCK
  }
  return files
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const lines = (bytes: Buffer | undefined) => (bytes?.toString('utf8') ?? '').split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>)
const read = async (body: AsyncIterable<Uint8Array>) => {
  const parts: Buffer[] = []
  for await (const chunk of body) parts.push(Buffer.from(chunk))
  return Buffer.concat(parts)
}

describe('exporting an instance (decision 0003 point 11)', () => {
  let test: TestDatabase
  let auth: TeamAuth
  let ports: ReturnType<typeof memoryCoordination>
  let clock: ReturnType<typeof manualClock>
  let ann: TeamMember
  let annCookie: Headers
  let annApp: { totpURI: string }
  let root: string
  const vault = createVault('v'.repeat(32))
  /** What was emailed: the admins are told of every export. */
  let sent: { to: string[], subject: string, text: string }[] = []

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    cache: ports.cache,
    messages: ports.messages,
    counters: ports.counters,
    leases: ports.leases,
    vault,
    adminUrl: 'https://admin.example.com',
    mail: { send: async (message) => {
      sent.push(message)
      return {}
    } }
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const as = (member: TeamMember) => context({ id: member.id, role: member.role, name: member.name })
  let step = 0
  const code = () => totp(annApp.totpURI, Date.now() + 30_000 * (step++ % 2))
  const signInAs = async (email: string) => cookiesOf((await signIn(context(null), auth, { email, password: PASSWORD }, new Headers())).headers)
  const identity = (cookie: Headers) => ({ auth, headers: cookie })
  const ticket = async () => (await confirmTakeData(as(ann), instanceDataProducer, identity(annCookie), { password: PASSWORD, code: code() })).ticket
  const exportWith = async (value: string) => startTakeData(as(ann), instanceDataProducer, identity(annCookie), { ticket: value }, { ip: '203.0.113.7' })

  // The built-in collections only (forms): no plugin is installed.
  beforeAll(() => {
    clearCollections()
    resetPermissions()
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    root = await mkdtemp(path.join(tmpdir(), 'shade-export-'))
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
    clock = manualClock(Date.now())
    ports = memoryCoordination(clock)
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
    await rm(root, { recursive: true, force: true })
  })

  it('stays with the admin role: never a custom role\'s, a plugin\'s, an automation token\'s or MCP\'s', async () => {
    expect(can({ role: 'admin' }, 'instance.export')).toBe(true)
    expect(can({ role: 'editor' }, 'instance.export')).toBe(false)
    expect(can({ role: 'ai' }, 'instance.export')).toBe(false)
    expect(isAssignable('instance.export')).toBe(false)
    expect(!mayHold('plugin', 'instance.export')).toBe(true)
    expect(!mayHold('token', 'instance.export')).toBe(true)
    expect(isMcpForbidden('instance.export')).toBe(true)
    const editor = await createTeamMember(system(), { email: 'ed@example.com', name: 'Ed', role: 'editor', password: PASSWORD })
    await expect(takeDataFactors(as(editor), instanceDataProducer)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(takeDataFactors(context({ id: ann.id, role: 'admin', name: 'Ann', token: { kind: 'automation', actions: ['media.read'] } }), instanceDataProducer)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('asks for a second factor that is set up and the right password, and takes a ticket only once, in its session', async () => {
    expect(await takeDataFactors(as(ann), instanceDataProducer)).toEqual({ twoFactor: true, passkey: false, email: true, perDay: TAKE_DATA_PER_DAY })
    const bob = await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    const bobCookie = await signInAs('bob@example.com')
    await expect(confirmTakeData(as(bob), instanceDataProducer, identity(bobCookie), { password: PASSWORD, code: '123456' })).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.takeData.errors.needsSecondFactor' })
    await expect(confirmTakeData(as(ann), instanceDataProducer, identity(annCookie), { password: 'wrong password', code: code() })).rejects.toMatchObject({ code: 'VALIDATION' })

    const value = await ticket()
    await read((await exportWith(value)).body)
    await expect(exportWith(value)).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.takeData.errors.confirmationLapsed' })
    // Another admin cannot use one either.
    await expect(startTakeData(as(bob), instanceDataProducer, identity(bobCookie), { ticket: await ticket() }, { ip: null })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('streams a .tar whose files match the manifest, holds the content and no secret, and is audited before the first byte', async () => {
    // Content: a form, published and changed since; its submissions; a picture; a user; secrets of every kind.
    const form = await createEntry(as(ann), 'forms', { data: { title: 'Contact', fields: [{ label: 'Name', type: 'text' }], submitLabel: 'Send', successMessage: 'Thanks' } })
    const published = await publishEntry(as(ann), 'forms', form.id, {})
    await saveEntry(as(ann), 'forms', form.id, { data: { title: 'Contact us', fields: [{ label: 'Name', type: 'text' }], submitLabel: 'Send', successMessage: 'Thanks' }, baseVersionId: published.meta.latestVersionId })
    await test.db.insert(formSubmissions).values([
      { formId: form.id, answers: [{ id: 'a', label: 'Name', value: '=Jan' }], ipHash: 'visitor-ip-hash-0044', createdAt: new Date('2026-11-01T10:00:00Z') },
      { formId: form.id, answers: [{ id: 'a', label: 'Name', value: 'Piet' }, { id: 'b', label: 'Note', value: 'Hallo, "wereld"' }], createdAt: new Date('2026-11-02T10:00:00Z') }
    ])
    const picture = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#3a7' } }).png().toBuffer())
    const media = await uploadMedia(as(ann), { filename: 'team photo.png', data: picture })
    await test.db.insert(users).values({ email: 'visitor@example.org', name: 'Visitor', emailVerified: true })
    const token = await createApiToken(as(ann), { name: 'site build', kind: 'read' })
    const [account] = await test.db.select().from(tables.authAccounts)
    const [twoFactor] = await test.db.select().from(tables.authTwoFactors)
    // The wording an admin gave one of core's emails (decision 0010 point 30).
    await test.db.insert(tables.emailTemplates).values({ template: 'team.invite', language: 'nl', subject: 'Welkom bij {siteName}', body: 'Kies je wachtwoord: {link}', updatedAt: new Date('2026-11-10T10:00:00Z') })

    const started = await exportWith(await ticket())
    expect(started.filename).toBe(`admin.example.com-export-${new Date().toISOString().slice(0, 10)}.tar`)

    // Audited and leased before the first byte: a second export waits for this one.
    const [entry] = (await listAudit(as(ann), { action: 'data.taken' })).items
    expect(entry).toMatchObject({ action: 'data.taken', targetType: 'instance', meta: { kind: 'instance', bytes: started.bytes, parts: { collections: 1, entries: 1, media: 1, missingMedia: 0, forms: 1, submissions: 2, teamMembers: 1, users: 1, plugins: [] } } })
    expect((entry!.meta as { ipHash: string }).ipHash).toBe(vault.hash('203.0.113.7'))
    expect(JSON.stringify(entry)).not.toContain('203.0.113.7')
    await expect(exportWith(await ticket())).rejects.toMatchObject({ code: 'CONFLICT' })

    const tar = await read(started.body)
    expect(tar.length).toBe(started.bytes)
    const files = untar(tar)
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as InstanceExportManifest
    expect(manifest).toMatchObject({ format: 'shade-export/1', address: 'https://admin.example.com', languages: { default: 'nl', others: [] }, missingMedia: [] })
    expect([...files.keys()]).toEqual(['README.md', ...manifest.files.map(file => file.path), 'manifest.json'])
    for (const file of manifest.files) {
      expect(files.get(file.path)!.length).toBe(file.bytes)
      expect(sha256(files.get(file.path)!)).toBe(file.sha256)
    }
    expect(manifest.files.map(file => file.path)).toEqual([
      'collections/forms.schema.json',
      'collections/forms.ndjson',
      'media/media.ndjson',
      `media/files/${media.id}/team photo.png`,
      `forms/${form.id}.ndjson`,
      `forms/${form.id}.csv`,
      'team.ndjson',
      'users.ndjson',
      'settings.json'
    ])

    // The entry: what is published, with the draft beside it.
    const [exported] = lines(files.get('collections/forms.ndjson'))
    expect(exported).toMatchObject({ id: form.id, status: 'published', data: { title: 'Contact' }, draft: { data: { title: 'Contact us' } } })
    expect(manifest.files.find(file => file.path === 'collections/forms.ndjson')!.rows).toBe(1)
    // The original as stored (the upload took its metadata out), byte for byte, and its details.
    const [row] = await test.db.select().from(tables.media)
    const stored = (await system().files.get(row!.storageKey))!
    expect(sha256(files.get(`media/files/${media.id}/team photo.png`)!)).toBe(sha256(stored))
    expect(lines(files.get('media/media.ndjson'))).toEqual([expect.objectContaining({ id: media.id, filename: 'team photo.png', type: 'image/png', size: stored.length, alt: { nl: '' } })])
    // The submissions, as NDJSON and as the CSV the form's screen gives.
    expect(lines(files.get(`forms/${form.id}.ndjson`)).map(row => row.answers)).toEqual([[{ label: 'Name', value: '=Jan' }], [{ label: 'Name', value: 'Piet' }, { label: 'Note', value: 'Hallo, "wereld"' }]])
    expect(files.get(`forms/${form.id}.csv`)!.toString('utf8')).toBe(await exportFormSubmissions(as(ann), form.id))
    expect(lines(files.get('team.ndjson'))).toEqual([expect.objectContaining({ id: ann.id, name: 'Ann', email: 'ann@example.com', role: 'admin' })])
    expect(lines(files.get('users.ndjson'))).toEqual([expect.objectContaining({ email: 'visitor@example.org', roles: [], lastSeenAt: null })])
    expect(JSON.parse(files.get('settings.json')!.toString('utf8'))).toMatchObject({
      site: { siteName: expect.any(String) },
      providers: { email: { smtp: { host: 'smtp.example.org' } } },
      emailTemplates: [{ template: 'team.invite', language: 'nl', subject: 'Welkom bij {siteName}', body: 'Kies je wachtwoord: {link}', updatedAt: '2026-11-10T10:00:00.000Z' }]
    })

    // No secret of any kind, nor the visitor's IP hash.
    const all = tar.toString('latin1')
    for (const secret of [account!.password!, twoFactor!.secret, twoFactor!.backupCodes, token.raw, PROVIDER_SECRET, 'visitor-ip-hash-0044']) expect(all).not.toContain(secret)
    for (const name of ['password', 'secret', 'token', 'ipHash', 'storageKey', 'variants']) expect(all).not.toContain(`"${name}"`)
  })

  it('tells the admins in the wording an admin edited, in the language of each, else the default (decision 0010 point 30)', async () => {
    await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    await test.db.update(tables.teamMembers).set({ locale: 'en' }).where(eq(tables.teamMembers.email, 'bob@example.com'))
    await test.db.update(tables.teamMembers).set({ locale: 'nl' }).where(eq(tables.teamMembers.email, 'ann@example.com'))
    await test.db.insert(tables.emailTemplates).values({ template: 'alerts.instance-exported', language: 'nl', subject: 'Export door {who}', body: '{who}: {size}, {teamMembers} teamleden.' })
    const started = await exportWith(await ticket())
    for await (const chunk of started.body) void chunk
    expect(sent.find(message => message.to.includes('ann@example.com'))).toMatchObject({ subject: 'Export door Ann', text: expect.stringMatching(/^Ann: \d+\.\d MB, 2 teamleden\.$/) })
    expect(sent.find(message => message.to.includes('bob@example.com'))!.subject).toBe('My site: the instance was exported')
  })

  it('refuses until email is set up, so every admin is always told', async () => {
    const value = await ticket()
    await test.db.delete(tables.providerSettings)
    expect(await takeDataFactors(as(ann), instanceDataProducer)).toEqual({ twoFactor: true, passkey: false, email: false, perDay: TAKE_DATA_PER_DAY })
    const refused = { code: 'CONFLICT', key: 'team.takeData.errors.emailNotSetUp' }
    await expect(ticket()).rejects.toMatchObject(refused)
    await expect(exportWith(value)).rejects.toMatchObject(refused)
  })

  it('lists a media original that is not in storage instead of failing', async () => {
    const picture = new Uint8Array(await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).png().toBuffer())
    const media = await uploadMedia(as(ann), { filename: 'gone.png', data: picture })
    await rm(root, { recursive: true, force: true })
    const started = await exportWith(await ticket())
    const files = untar(await read(started.body))
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as InstanceExportManifest
    expect(manifest.missingMedia).toEqual([media.id])
    expect([...files.keys()].some(name => name.startsWith('media/files/'))).toBe(false)
    expect(lines(files.get('media/media.ndjson'))).toHaveLength(1)
  })

  it('runs five times a day at most; one that stops part way counts and frees the lease', async () => {
    for (let run = 0; run < TAKE_DATA_PER_DAY; run++) {
      // Signing in again is limited too (five tries in a quarter of an hour): one a quarter.
      await clock.advance(16 * 60_000)
      const started = await exportWith(await ticket())
      // Stopped after the first chunk, as a browser that goes away.
      for await (const chunk of started.body) {
        expect(chunk.length).toBeGreaterThan(0)
        break
      }
    }
    await clock.advance(16 * 60_000)
    await expect(exportWith(await ticket())).rejects.toMatchObject({ code: 'RATE_LIMITED', key: 'team.takeData.errors.perDay' })
  })

  describe('plugins (point 4)', () => {
    const shop = (overrides: Partial<ShadePlugin>): ExportedPlugin => ({ plugin: { name: 'shop', version: '1.2.0', ...overrides } as ShadePlugin, enabled: true, untrusted: false })
    const exportOf = async (plugins: ExportedPlugin[]) => {
      const ctx = withDb(system(), test.db)
      const write = (sink: Parameters<typeof writeExport>[1]) => writeExport(ctx, sink, plugins)
      const plan = await measure(write)
      const files = untar(await read(streamExport(write, plan, new TextEncoder().encode('readme'), () => new TextEncoder().encode('{}'), 2)))
      return { plan, files }
    }

    it('writes a trusted plugin\'s own files, and the default for one without `export` or untrusted', async () => {
      const own = shop({ export: async (_ctx, write) => {
        await write('orders.csv', 'id,total\r\n1,10\r\n')
        await write('orders/2026.ndjson', (function* () {
          yield '{"id":1}\n'
          yield new TextEncoder().encode('{"id":2}\n')
        })())
      } })
      const never = async () => {
        throw new Error('never called')
      }
      const untrusted: ExportedPlugin = { plugin: { name: 'notes', version: '0.1.0', settings: { fields: [], secrets: ['apiKey'] }, export: never } as unknown as ShadePlugin, enabled: false, untrusted: true }
      const { plan, files } = await exportOf([own, untrusted])
      expect(files.get('plugins/shop/orders.csv')!.toString()).toBe('id,total\r\n1,10\r\n')
      expect(plan.files.find(file => file.path === 'plugins/shop/orders/2026.ndjson')).toMatchObject({ rows: 2 })
      expect(JSON.parse(files.get('plugins/notes/settings.json')!.toString())).toEqual({})
    })

    it('refuses a path outside the plugin\'s folder or written twice, and a file that differs the second time', async () => {
      await expect(exportOf([shop({ export: async (_ctx, write) => write('../users.ndjson', 'x') })])).rejects.toThrow(/not a path/)
      await expect(exportOf([shop({ export: async (_ctx, write) => {
        await write('a.txt', 'x')
        await write('a.txt', 'x')
      } })])).rejects.toThrow(/twice/)
      let run = 0
      await expect(exportOf([shop({ export: async (_ctx, write) => write('a.txt', String(run++)) })])).rejects.toThrow(/changed while it was exported/)
    })
  })

  it('keeps names safe and short in the tar', () => {
    expect(mediaFileName('../../a\u0007.png')).toBe('.._.._a_.png')
    expect(mediaFileName('..')).toBe('file')
    const long = mediaFileName(`${'é'.repeat(80)}.jpeg`)
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(100)
    expect(long.endsWith('.jpeg')).toBe(true)
    expect(pluginPathProblem('orders/2026.csv')).toBeNull()
    for (const bad of ['/etc/passwd', 'a/../b', './a', 'a//b', 'a b']) expect(pluginPathProblem(bad)).not.toBeNull()
  })
})
