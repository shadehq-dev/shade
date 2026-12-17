import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { manualClock, memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { can, mayHold } from '../../../../../kernel/permissions.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { isMcpForbidden } from '../../../../../modules/ai/ai/server/mcp/tools.ts'
import { listAudit } from '../../../../../modules/audit/audit/server/index.ts'
import { recordAudit } from '../../../../../kernel/events/index.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../kernel/actor.ts'
import type { AuditExportFormat, AuditExportQuery } from '../../../../../modules/audit/audit/shared/audit.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { providerSettings } from '../../../../../kernel/providers/providers.sql.ts'
import { writeProviderSettings } from '../../../../../kernel/providers/settings.ts'
import type { TeamMember } from '../../../../../modules/team/team/shared/auth.ts'
import { isAssignable } from '../../../../../modules/team/team/shared/roles.ts'
import { createTeamAuth, type TeamAuth } from '../../../../../modules/team/team/server/auth-loader.ts'
import { AUDIT_EXPORTS_PER_DAY, auditDataProducer } from '../../../../../modules/team/team/server/audit-export.ts'
import { confirmTakeData, startTakeData, takeDataFactors, takeDataResult } from '../../../../../modules/team/team/server/take-data.ts'
import { confirmTwoFactor, createTeamMember, signIn, startTwoFactor } from '../../../../../modules/team/team/server/team.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { cookiesOf, totp } from '../../../../testing/team-auth.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

/*
 * Exporting the audit log (decision 0018 point 12), the kind `audit` of the one way a copy of the instance's data leaves it
 * (the shell's own rules: `take-data.test.ts`): admins only, after signing in again with the password and a second factor;
 * a ticket for one export (its format and filters), one session, five minutes, used once; the file read in one
 * snapshot, its SHA-256 and count audited with the IP as a keyed hash; one at a time and ten a day. Real team sign-in
 * and codes.
 */

const PASSWORD = 'a long enough password'
const TODAY = new Date().toISOString().slice(0, 10)

/** Email set up to a host that does not exist (the contexts below send through `mail`, so nothing leaves). */
const setUpEmail = (db: ServiceContext['db'], ctx: ServiceContext) =>
  db.transaction(tx => writeProviderSettings(tx, ctx, 'email', { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }, { smtpPassword: 'geheim123' }))

describe('exporting the audit log (decision 0018 point 12)', () => {
  let test: TestDatabase
  let auth: TeamAuth
  let ports: ReturnType<typeof memoryCoordination>
  let clock: ReturnType<typeof manualClock>
  let ann: TeamMember
  let annCookie: Headers
  let annApp: { totpURI: string }
  const vault = createVault('v'.repeat(32))
  /** What was emailed: the admins are told of every export. */
  let sent: { to: string[], subject: string, text: string }[] = []

  const context = (actor: ServiceContext['actor']): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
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
  let step = 0
  const code = () => totp(annApp.totpURI, Date.now() + 30_000 * (step++ % 2))
  const signInAs = async (email: string) => cookiesOf((await signIn(context(null), auth, { email, password: PASSWORD }, new Headers())).headers)
  const identity = (cookie: Headers) => ({ auth, headers: cookie })
  const ticketFor = async (query: AuditExportQuery = { from: TODAY, to: TODAY }, format: AuditExportFormat = 'csv') =>
    (await confirmTakeData(as(ann), auditDataProducer, identity(annCookie), { password: PASSWORD, code: code(), options: { format, query } })).ticket
  const exportWith = async (ticket: string) => startTakeData(as(ann), auditDataProducer, identity(annCookie), { ticket }, { ip: '203.0.113.7' })
  const read = async (body: AsyncIterable<Uint8Array>) => {
    const parts: Buffer[] = []
    for await (const chunk of body) parts.push(Buffer.from(chunk))
    return Buffer.concat(parts)
  }

  beforeEach(async () => {
    test = await createTestDatabase()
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
  })

  it('stays with the admin role: never a custom role\'s, a module\'s, an automation token\'s or MCP\'s', async () => {
    expect(can({ role: 'admin' }, 'audit.export')).toBe(true)
    expect(can({ role: 'editor' }, 'audit.export')).toBe(false)
    expect(can({ role: 'ai' }, 'audit.export')).toBe(false)
    expect(isAssignable('audit.export')).toBe(false)
    expect(!mayHold('package', 'audit.export')).toBe(true)
    expect(!mayHold('token', 'audit.export')).toBe(true)
    expect(isMcpForbidden('audit.export')).toBe(true)
    const editor = await createTeamMember(system(), { email: 'ed@example.com', name: 'Ed', role: 'editor', password: PASSWORD })
    await expect(takeDataFactors(as(editor), auditDataProducer)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // An automation token acts for its owner but is never them.
    await expect(takeDataFactors(context({ id: ann.id, role: 'admin', name: 'Ann', token: { kind: 'automation', actions: ['audit.read'] } }), auditDataProducer)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('asks for a second factor that is set up, the right password and days the export takes', async () => {
    expect(await takeDataFactors(as(ann), auditDataProducer)).toEqual({ twoFactor: true, passkey: false, email: true, perDay: AUDIT_EXPORTS_PER_DAY, earliest: TODAY })
    const bob = await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    const bobCookie = await signInAs('bob@example.com')
    const query = { from: TODAY, to: TODAY }
    await expect(confirmTakeData(as(bob), auditDataProducer, identity(bobCookie), { password: PASSWORD, code: '123456', options: { format: 'csv', query } })).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.takeData.errors.needsSecondFactor' })
    await expect(confirmTakeData(as(ann), auditDataProducer, identity(annCookie), { password: 'wrong password', code: code(), options: { format: 'csv', query } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(confirmTakeData(as(ann), auditDataProducer, identity(annCookie), { password: PASSWORD, code: code(), options: { format: 'csv', query: { from: '2025-01-01', to: '2026-01-02' } } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(confirmTakeData(as(ann), auditDataProducer, identity(annCookie), { password: PASSWORD, code: code(), options: { format: 'csv', query: { to: TODAY } } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('tells the admins in the wording an admin edited, in the language of each, else the default (decision 0013 point 23)', async () => {
    await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    await test.owner.update(tables.teamMembers).set({ locale: 'en' }).where(eq(tables.teamMembers.email, 'bob@example.com'))
    await test.owner.update(tables.teamMembers).set({ locale: 'nl' }).where(eq(tables.teamMembers.email, 'ann@example.com'))
    await test.owner.insert(tables.emailTemplates).values({ template: 'alerts.audit-exported', language: 'nl', subject: 'Auditlog door {who}', body: '{who}: {format} van {from} tot {to}: {entries} ({sha256})' })
    const started = await exportWith(await ticketFor())
    await read(started.body)
    expect(sent.find(message => message.to.includes('ann@example.com'))).toMatchObject({ subject: 'Auditlog door Ann', text: `Ann: CSV van ${TODAY} tot ${TODAY}: ${String(started.result.entries)} (${String(started.result.sha256)})` })
    expect(sent.find(message => message.to.includes('bob@example.com'))!.subject).toBe('My site: the audit log was exported')
  })

  it('streams the file its audit entry describes: count, size and SHA-256, the filters, and the IP only hashed', async () => {
    await test.db.transaction(tx => recordAudit({ db: tx }, as(ann), { action: 'settings.update', targetType: 'settings', summary: '=1+1 changed the site name' }))
    await test.db.transaction(tx => recordAudit({ db: tx }, as(ann), { action: 'settings.update', targetType: 'settings', summary: 'Changed the time zone' }))
    const query = { from: TODAY, to: TODAY, action: 'settings.update' }
    const started = await exportWith(await ticketFor(query, 'csv'))
    const file = await read(started.body)
    expect(started).toMatchObject({ filename: `audit-log-${TODAY}-to-${TODAY}.csv`, contentType: 'text/csv; charset=utf-8', bytes: file.length, result: { entries: 2 } })
    expect(createHash('sha256').update(file).digest('hex')).toBe(started.result.sha256)
    const lines = file.toString('utf8').replace('\uFEFF', '').trimEnd().split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain(',\'=1+1 changed the site name,')

    const entries = await listAudit(system(), { action: 'data.taken' })
    expect(entries.items).toMatchObject([{ actorName: 'Ann', targetType: 'audit_log', meta: { kind: 'audit', format: 'csv', query, entries: 2, bytes: file.length, sha256: started.result.sha256, ipHash: vault.hash('203.0.113.7') } }])
    expect(JSON.stringify(entries.items)).not.toContain('203.0.113.7')

    // The export's own entry is not in its file: the file is what the log held when it began.
    const second = await exportWith(await ticketFor({ from: TODAY, to: TODAY }, 'ndjson'))
    const ndjson = (await read(second.body)).toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line) as { action: string })
    expect(second.result.entries).toBe(ndjson.length)
    expect(ndjson.filter(line => line.action === 'data.taken')).toHaveLength(1)
  })

  it('gives the export\'s count, size and SHA-256 back to the admin who started it, in that session, for the browser that saves it as it streams', async () => {
    const ticket = await ticketFor()
    // Not before the export started.
    await expect(takeDataResult(as(ann), auditDataProducer, identity(annCookie), { ticket })).rejects.toMatchObject({ code: 'NOT_FOUND', key: 'team.takeData.errors.noResult' })
    const started = await exportWith(ticket)
    const file = await read(started.body)
    expect(await takeDataResult(as(ann), auditDataProducer, identity(annCookie), { ticket })).toEqual({ filename: started.filename, entries: started.result.entries, bytes: file.length, sha256: createHash('sha256').update(file).digest('hex') })
    // Not for a sign-in still waiting for its second factor, nor for another ticket.
    await expect(takeDataResult(as(ann), auditDataProducer, identity(await signInAs('ann@example.com')), { ticket })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(takeDataResult(as(ann), auditDataProducer, identity(annCookie), { ticket: 'made-up' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('takes a ticket once, and only with a full session', async () => {
    const ticket = await ticketFor()
    await read((await exportWith(ticket)).body)
    await expect(exportWith(ticket)).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.takeData.errors.confirmationLapsed' })
    // A sign-in still waiting for its second factor is no session to export with.
    const halfway = await signInAs('ann@example.com')
    await expect(startTakeData(as(ann), auditDataProducer, identity(halfway), { ticket: await ticketFor() }, { ip: null })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('refuses until email is set up, so every admin is always told', async () => {
    const ticket = await ticketFor()
    await test.owner.delete(providerSettings)
    expect(await takeDataFactors(as(ann), auditDataProducer)).toEqual({ twoFactor: true, passkey: false, email: false, perDay: AUDIT_EXPORTS_PER_DAY, earliest: TODAY })
    const refused = { code: 'CONFLICT', key: 'team.takeData.errors.emailNotSetUp' }
    await expect(ticketFor()).rejects.toMatchObject(refused)
    await expect(exportWith(ticket)).rejects.toMatchObject(refused)
  })

  it('runs one export at a time, gives the lease back when a stream ends or is dropped, and allows ten a day', async () => {
    // Signing in again is limited too (5 tries in 15 minutes): each ticket here comes 16 minutes after the one before.
    const ticket = async () => {
      await clock.advance(16 * 60_000)
      return ticketFor()
    }
    const first = await exportWith(await ticket())
    await expect(exportWith(await ticket())).rejects.toMatchObject({ code: 'CONFLICT', key: 'team.takeData.errors.running' })
    await read(first.body)
    // A browser that stops reading: the iterator is returned, and the lease and the snapshot go back.
    const dropped = (await exportWith(await ticket())).body[Symbol.asyncIterator]()
    await dropped.next()
    await dropped.return?.()
    for (let i = 2; i < AUDIT_EXPORTS_PER_DAY; i++) await read((await exportWith(await ticket())).body)
    await expect(exportWith(await ticket())).rejects.toMatchObject({ code: 'RATE_LIMITED', key: 'team.takeData.errors.perDay' })
  })
})
