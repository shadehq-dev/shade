import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withDb, type ServiceContext } from '../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { can, mayHold } from '../../../../kernel/permissions.ts'
import type { ShadeModule } from '../../../../kernel/modules/define.ts'
import { read, untar } from '../../../testing/instance-export.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { isMcpForbidden } from '../../../../modules/ai/ai/server/mcp/tools.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../modules/audit/audit/server/audit.ts'
import '../../../../modules/email/email/server/email.ts'
import { createEntry, publishEntry, saveEntry } from '../../../../modules/content/entries/server/index.ts'
import { createLocalFiles } from '../../../../modules/media/media/server/files/index.ts'
import { uploadMedia } from '../../../../modules/media/media/server/media.ts'
import type { ExportedModule } from '../../../../modules/packages/packages/server/export-data.ts'
import { writeProviderSettings } from '../../../../kernel/providers/settings.ts'
import type { TeamMember } from '../../../../modules/team/team/shared/auth.ts'
import { isAssignable } from '../../../../modules/team/team/shared/roles.ts'
import { createTeamAuth, type TeamAuth } from '../../../../modules/team/team/server/auth-loader.ts'
import { confirmTwoFactor, createApiToken, createTeamMember, signIn, startTwoFactor } from '../../../../modules/team/team/server/team.ts'
import type { InstanceExportManifest } from '../../../../features/instance-export/shared/instance-export.ts'
import { instanceDataProducer } from '../../../../features/instance-export/server/export.ts'
import { confirmTakeData, startTakeData, TAKE_DATA_PER_DAY, takeDataFactors } from '../../../../modules/team/team/server/take-data.ts'
import { mediaFileName, modulePathProblem, writeExport } from '../../../../features/instance-export/server/layout.ts'
import { measure, streamExport } from '../../../../features/instance-export/server/stream.ts'
import { cookiesOf, totp } from '../../../testing/team-auth.ts'
import { loadEntryProbe, probeCollections, resetEntryProbe } from '../../../testing/fixtures/modules/entry-probe/testing.ts'
import { insertAccounts } from '../../../testing/accounts.ts'
// RS5d: the accounts' entities register themselves; the test entity registers for the export too.
import '../../../../modules/accounts/accounts/server/entity-exports.ts'
import { registerEntityExport } from '../../../../kernel/entities/index.ts'
import { widgetsEntity, widgetsTable, widgetsExportAccess, CREATE_WIDGETS_TABLE } from '../../../testing/fixtures/entities.ts'
import { asTestContext } from '../../../../test/testing/context.ts'
import { requiredFilesPort } from '../../../../kernel/service-ports.ts'

registerEntityExport(widgetsEntity, widgetsTable, widgetsExportAccess)

const COLLECTION_FILES = [...probeCollections].sort((a, b) => a.slug.localeCompare(b.slug)).flatMap(collection => [`collections/${collection.slug}.schema.json`, `collections/${collection.slug}.ndjson`])

/*
 * Exporting an instance (decision 0007 point 11, Part 1): admins only, after signing in again with the password and a second
 * factor; a ticket for one session, five minutes, used once; the instance read in one snapshot, measured, then streamed
 * as a `.tar` whose every file matches `manifest.json`; never a secret; audited with the IP only hashed; one at a time
 * and five a day. Real team sign-in and codes.
 */

const PASSWORD = 'a long enough password'
const PROVIDER_SECRET = 'smtp-password-that-must-stay-home'

/** Email set up to a host that does not exist (the contexts below send through `mail`, so nothing leaves). */
const setUpEmail = (db: ServiceContext['db'], ctx: ServiceContext) =>
  db.transaction(tx => writeProviderSettings(tx, ctx, 'email', { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }, { smtpPassword: PROVIDER_SECRET }))

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const lines = (bytes: Buffer | undefined) => (bytes?.toString('utf8') ?? '').split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>)

describe('exporting an instance (decision 0007 point 11)', () => {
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

  const context = (actor: ServiceContext['actor']): ServiceContext => asTestContext({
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

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    // The entry-probe fixture's collections hold the content: no other module is installed.
    await loadEntryProbe(test)
    // RS5d: the test entity's table exists here, so its file has a row.
    await test.owner.execute(CREATE_WIDGETS_TABLE)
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
    expect(!mayHold('package', 'instance.export')).toBe(true)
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
    // Content: a post, published and changed since; a picture; a user; secrets of every kind.
    const post = await createEntry(as(ann), 'entry-probe-posts', { data: { title: 'Contact', slug: 'contact', date: '2026-11-01' } })
    const published = await publishEntry(as(ann), 'entry-probe-posts', post.id, {})
    await saveEntry(as(ann), 'entry-probe-posts', post.id, { data: { title: 'Contact us', slug: 'contact', date: '2026-11-01' }, baseVersionId: published.meta.latestVersionId })
    const picture = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#3a7' } }).png().toBuffer())
    const media = await uploadMedia(as(ann), { filename: 'team photo.png', data: picture })
    const [visitor] = await insertAccounts(test.db, [{ email: 'visitor@example.org', name: 'Visitor' }])
    // RS5d: an organisation (the audit's gap: it was missing from the export), and a row of the test entity.
    const [organisation] = await test.owner.insert(tables.organisations).values({ name: 'Voorbeeld BV' }).returning()
    await test.owner.insert(tables.organisationMembers).values({ organisationId: organisation!.id, accountId: visitor!.id, rank: 'owner' })
    await test.owner.insert(widgetsTable).values({ title: 'First widget', amount: 10, published: true, kind: 'a', ownerId: visitor!.id, seoHeading: 'SEO' })
    const token = await createApiToken(as(ann), { name: 'site build', kind: 'read' })
    const [account] = await test.owner.select().from(tables.teamCredentials)
    const [twoFactor] = await test.owner.select().from(tables.teamTwoFactors)
    // The wording an admin gave one of core's emails (decision 0013 point 23).
    await test.owner.insert(tables.emailTemplates).values({ template: 'team.invite', language: 'nl', subject: 'Welkom bij {siteName}', body: 'Kies je wachtwoord: {link}', updatedAt: new Date('2026-11-10T10:00:00Z') })

    const started = await exportWith(await ticket())
    expect(started.filename).toBe(`admin.example.com-export-${new Date().toISOString().slice(0, 10)}.tar`)

    // Audited and leased before the first byte: a second export waits for this one.
    const [entry] = (await listAudit(as(ann), { action: 'data.taken' })).items
    expect(entry).toMatchObject({ action: 'data.taken', targetType: 'instance', meta: { kind: 'instance', bytes: started.bytes, parts: { collections: probeCollections.length, entries: 1, media: 1, missingMedia: 0, teamMembers: 1, accounts: 1, plugins: ['entry-probe'] } } })
    expect((entry!.meta as { ipHash: string }).ipHash).toBe(vault.hash('203.0.113.7'))
    expect(JSON.stringify(entry)).not.toContain('203.0.113.7')
    await expect(exportWith(await ticket())).rejects.toMatchObject({ code: 'CONFLICT' })

    const tar = await read(started.body)
    expect(tar.length).toBe(started.bytes)
    const files = untar(tar)
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as InstanceExportManifest
    expect(manifest).toMatchObject({ format: 'shade-export/2', address: 'https://admin.example.com', languages: { default: 'nl', others: [] }, missingMedia: [] })
    expect([...files.keys()]).toEqual(['README.md', ...manifest.files.map(file => file.path), 'manifest.json'])
    for (const file of manifest.files) {
      expect(files.get(file.path)!.length).toBe(file.bytes)
      expect(sha256(files.get(file.path)!)).toBe(file.sha256)
    }
    expect(manifest.files.map(file => file.path)).toEqual([
      ...COLLECTION_FILES,
      'media/media.ndjson',
      `media/files/${media.id}/team photo.png`,
      'team.ndjson',
      'entities/accounts/account-roles.ndjson',
      'entities/accounts/accounts.ndjson',
      'entities/accounts/organisation-members.ndjson',
      'entities/accounts/organisations.ndjson',
      'entities/test-entities/widgets.ndjson',
      'settings.json',
      'modules/entry-probe/settings.json'
    ])
    // RS5d: the personal fields are marked in the manifest.
    expect(manifest.personal).toEqual([
      { path: 'entities/accounts/accounts.ndjson', fields: [{ name: 'email', kind: 'address' }, { name: 'name', kind: 'name' }] }
    ])

    // The entry: what is published, with the draft beside it.
    const [exported] = lines(files.get('collections/entry-probe-posts.ndjson'))
    expect(exported).toMatchObject({ id: post.id, status: 'published', data: { title: 'Contact' }, draft: { data: { title: 'Contact us' } } })
    expect(manifest.files.find(file => file.path === 'collections/entry-probe-posts.ndjson')!.rows).toBe(1)
    // The original as stored (the upload took its metadata out), byte for byte, and its details.
    const [row] = await test.owner.select().from(tables.media)
    const stored = (await requiredFilesPort(system()).get(row!.storageKey))!
    expect(sha256(files.get(`media/files/${media.id}/team photo.png`)!)).toBe(sha256(stored))
    expect(lines(files.get('media/media.ndjson'))).toEqual([expect.objectContaining({ id: media.id, filename: 'team photo.png', type: 'image/png', size: stored.length, alt: { nl: '' } })])
    expect(lines(files.get('team.ndjson'))).toEqual([expect.objectContaining({ id: ann.id, name: 'Ann', email: 'ann@example.com', role: 'admin' })])
    // RS5d: the accounts, the organisations and the test entity come from their declarations: fields in declaration order,
    // references by id.
    expect(lines(files.get('entities/accounts/accounts.ndjson'))).toEqual([
      expect.objectContaining({ id: visitor!.id, data: { email: 'visitor@example.org', name: 'Visitor' } })
    ])
    expect(lines(files.get('entities/accounts/organisations.ndjson'))).toEqual([
      expect.objectContaining({ id: organisation!.id, data: { name: 'Voorbeeld BV' } })
    ])
    expect(lines(files.get('entities/accounts/organisation-members.ndjson'))).toEqual([
      expect.objectContaining({ data: { organisation: organisation!.id, account: visitor!.id, rank: 'owner' } })
    ])
    const [widget] = lines(files.get('entities/test-entities/widgets.ndjson'))
    expect(widget).toMatchObject({ data: { title: 'First widget', amount: 10, published: true, kind: 'a', owner: visitor!.id, seo: { heading: 'SEO' } } })
    // The declaration order is the file's: title, amount, published, kind, owner, seo.
    expect(Object.keys(widget!.data as Record<string, unknown>)).toEqual(['title', 'amount', 'published', 'kind', 'owner', 'seo'])
    expect(JSON.parse(files.get('settings.json')!.toString('utf8'))).toMatchObject({
      site: { siteName: expect.any(String) },
      providers: { email: { smtp: { host: 'smtp.example.org' } } },
      emailTemplates: [{ template: 'team.invite', language: 'nl', subject: 'Welkom bij {siteName}', body: 'Kies je wachtwoord: {link}', updatedAt: '2026-11-10T10:00:00.000Z' }]
    })

    // No secret of any kind.
    const all = tar.toString('latin1')
    for (const secret of [account!.password!, twoFactor!.secret, twoFactor!.backupCodes, token.raw, PROVIDER_SECRET]) expect(all).not.toContain(secret)
    for (const name of ['password', 'secret', 'token', 'ipHash', 'storageKey', 'variants']) expect(all).not.toContain(`"${name}"`)
  })

  it('tells the admins in the wording an admin edited, in the language of each, else the default (decision 0013 point 23)', async () => {
    await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    await test.owner.update(tables.teamMembers).set({ locale: 'en' }).where(eq(tables.teamMembers.email, 'bob@example.com'))
    await test.owner.update(tables.teamMembers).set({ locale: 'nl' }).where(eq(tables.teamMembers.email, 'ann@example.com'))
    await test.owner.insert(tables.emailTemplates).values({ template: 'alerts.instance-exported', language: 'nl', subject: 'Export door {who}', body: '{who}: {size}, {teamMembers} teamleden.' })
    const started = await exportWith(await ticket())
    for await (const chunk of started.body) void chunk
    expect(sent.find(message => message.to.includes('ann@example.com'))).toMatchObject({ subject: 'Export door Ann', text: expect.stringMatching(/^Ann: \d+\.\d MB, 2 teamleden\.$/) })
    expect(sent.find(message => message.to.includes('bob@example.com'))!.subject).toBe('My site: your setup was exported')
  })

  it('refuses until email is set up, so every admin is always told', async () => {
    const value = await ticket()
    await test.owner.delete(tables.providerSettings)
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
    const shop = (overrides: Partial<ShadeModule>): ExportedModule => ({ plugin: { name: 'shop', version: '1.2.0', ...overrides } as ShadeModule, enabled: true, untrusted: false })
    const exportOf = async (plugins: ExportedModule[]) => {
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
      const untrusted: ExportedModule = { plugin: { name: 'notes', version: '0.1.0', settings: { fields: [], secrets: ['apiKey'] }, export: never } as unknown as ShadeModule, enabled: false, untrusted: true }
      const { plan, files } = await exportOf([own, untrusted])
      expect(files.get('modules/shop/orders.csv')!.toString()).toBe('id,total\r\n1,10\r\n')
      expect(plan.files.find(file => file.path === 'modules/shop/orders/2026.ndjson')).toMatchObject({ rows: 2 })
      expect(JSON.parse(files.get('modules/notes/settings.json')!.toString())).toEqual({})
    })

    it('refuses a path outside the plugin\'s folder or written twice, and a file that differs the second time', async () => {
      await expect(exportOf([shop({ export: async (_ctx, write) => write('../accounts.ndjson', 'x') })])).rejects.toThrow(/not a path/)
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
    expect(modulePathProblem('orders/2026.csv')).toBeNull()
    for (const bad of ['/etc/passwd', 'a/../b', './a', 'a//b', 'a b']) expect(modulePathProblem(bad)).not.toBeNull()
  })
})
