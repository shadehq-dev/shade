import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { moduleActor } from '../../../../../kernel/actor.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { backupDataProducer } from '../../../../../modules/backups/backups/server/download.ts'
import { instanceDataProducer } from '../../../../../features/instance-export/server/export.ts'
import { auditDataProducer } from '../../../../../modules/team/team/server/audit-export.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { providerSettings } from '../../../../../kernel/providers/providers.sql.ts'
import { writeProviderSettings } from '../../../../../kernel/providers/settings.ts'
import type { TeamMember } from '../../../../../modules/team/team/shared/auth.ts'
import { createTeamAuth, type TeamAuth } from '../../../../../modules/team/team/server/auth-loader.ts'
import { confirmTakeData, dataProducerOf, startTakeData, TAKE_DATA_PER_DAY, takeDataFactors, takeDataPasskeyOptions, type DataProducer } from '../../../../../modules/team/team/server/take-data.ts'
import { confirmTwoFactor, createTeamMember, signIn, startTwoFactor } from '../../../../../modules/team/team/server/team.ts'
import { cookiesOf, totp } from '../../../../testing/team-auth.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

/*
 * The one way a copy of the instance's data leaves it (decision 0007 point 10), with two made-up kinds: signing in again
 * gives a ticket bound to the admin, the session, the kind and what to take, used once; the producer's action decides who
 * may; email must be set up; one of each kind at a time and five a day; audited as `data.taken` and emailed in the
 * producer's wording before the first byte; what the producer holds is given back. Each kind's own file is tested beside
 * it (the backup: `test/modules/backups/backups/server/download.test.ts`). Real team sign-in and codes.
 */

const PASSWORD = 'a long enough password'

const setUpEmail = (db: ServiceContext['db'], ctx: ServiceContext) =>
  db.transaction(tx => writeProviderSettings(tx, ctx, 'email', { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }, { smtpPassword: 'geheim123' }))

async function drain(body: AsyncIterable<Uint8Array>): Promise<string> {
  let text = ''
  for await (const chunk of body) text += Buffer.from(chunk).toString()
  return text
}

describe('taking a copy of the instance\'s data (decision 0007 point 10)', () => {
  let test: TestDatabase
  let auth: TeamAuth
  let ports: ReturnType<typeof memoryCoordination>
  let clock: ReturnType<typeof manualClock>
  let ann: TeamMember
  let annCookie: Headers
  let annApp: { totpURI: string }
  let sent: { to: string[], subject: string, text: string }[] = []
  /** What each kind gave back, by kind. */
  let closed: string[] = []
  const vault = createVault('v'.repeat(32))

  /** A made-up kind: a file of `{ word }`, with an audit field and an email of its own. */
  const kind = (name: string, action: DataProducer['action'], fail = false): DataProducer<{ word: string }> => ({
    kind: name,
    action,
    source: 'team',
    options: z.strictObject({ word: z.string().min(1) }),
    check: async (_ctx, { word }) => {
      if (word === 'missing') throw new Error('not there')
    },
    prepare: async (_ctx, { word }) => ({
      filename: `${word}.txt`,
      contentType: 'text/plain',
      bytes: word.length,
      body: (async function* () {
        yield new TextEncoder().encode(word)
        if (fail) throw new Error('changed on the way')
      })(),
      audit: { targetType: 'instance', summary: `Took ${word}`, meta: { word } },
      email: async (_db, language, about) => ({ subject: `${about.siteName}: ${name} (${language})`, text: `${about.who} took ${word}` }),
      close: () => {
        closed.push(name)
      }
    })
  })
  const alpha = kind('alpha', 'backups.download')
  const beta = kind('beta', 'instance.export')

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
  /** A ticket, 16 minutes after the one before: signing in again is limited to 5 tries in 15 minutes. */
  const ticketFor = async (producer: DataProducer, word = 'hello') => {
    await clock.advance(16 * 60_000)
    return (await confirmTakeData(as(ann), producer, identity(annCookie), { password: PASSWORD, code: code(), options: { word } })).ticket
  }
  const take = async (producer: DataProducer, ticket: string) => startTakeData(as(ann), producer, identity(annCookie), { ticket }, { ip: '203.0.113.7' })

  beforeEach(async () => {
    test = await createTestDatabase()
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
    clock = manualClock(Date.now())
    ports = memoryCoordination(clock)
    sent = []
    closed = []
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

  it('finds a kind among the instance\'s, and nothing else', () => {
    expect(dataProducerOf([alpha, beta], 'beta')).toBe(beta)
    expect(() => dataProducerOf([alpha, beta], 'gamma')).toThrow(expect.objectContaining({ code: 'NOT_FOUND', key: 'team.takeData.errors.noKind' }))
  })

  it('refuses every core kind to editors, to tokens and to plugins: each kind\'s action decides', async () => {
    const editor = await createTeamMember(system(), { email: 'ed@example.com', name: 'Ed', role: 'editor', password: PASSWORD })
    const token = context({ id: ann.id, role: 'admin', name: 'Ann', token: { kind: 'automation', actions: ['backups.download', 'instance.export'] } })
    const plugin = context(moduleActor('probe'))
    for (const producer of [backupDataProducer(null), instanceDataProducer, auditDataProducer, alpha, beta]) {
      for (const who of [as(editor), token, plugin]) {
        await expect(takeDataFactors(who, producer), producer.kind).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(takeDataPasskeyOptions(who, producer, identity(annCookie)), producer.kind).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(confirmTakeData(who, producer, identity(annCookie), { password: PASSWORD, code: '123456' }), producer.kind).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(startTakeData(who, producer, identity(annCookie), { ticket: 'made-up' }, { ip: null }), producer.kind).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
    }
    expect(await takeDataFactors(as(ann), alpha)).toEqual({ twoFactor: true, passkey: false, email: true, perDay: TAKE_DATA_PER_DAY })
  })

  it('binds a ticket to its kind and its options, takes it once, and checks what to take before signing in again', async () => {
    await expect(confirmTakeData(as(ann), alpha, identity(annCookie), { password: PASSWORD, code: code(), options: { word: '' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(confirmTakeData(as(ann), alpha, identity(annCookie), { password: PASSWORD, code: code(), options: { word: 'missing' } })).rejects.toThrow('not there')
    const ticket = await ticketFor(alpha, 'mine')
    await expect(take(beta, ticket)).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.takeData.errors.confirmationLapsed' })
    // Used up by the refusal too.
    await expect(take(alpha, ticket)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const started = await take(alpha, await ticketFor(alpha, 'mine'))
    expect(started).toMatchObject({ filename: 'mine.txt', contentType: 'text/plain', bytes: 4 })
    expect(await drain(started.body)).toBe('mine')
  })

  it('audits and emails before the first byte, in the producer\'s words, and gives back what it holds', async () => {
    const started = await take(alpha, await ticketFor(alpha, 'mine'))
    const [entry] = (await listAudit(system(), { action: 'data.taken' })).items
    expect(entry).toMatchObject({ targetType: 'instance', summary: 'Took mine', actorName: 'Ann', meta: { kind: 'alpha', bytes: 4, ipHash: vault.hash('203.0.113.7'), word: 'mine' } })
    expect(JSON.stringify(entry)).not.toContain('203.0.113.7')
    expect(sent).toMatchObject([{ to: ['ann@example.com'], subject: expect.stringMatching(/^My site: alpha \((en|nl)\)$/), text: 'Ann took mine' }])
    expect(closed).toEqual([])
    await drain(started.body)
    expect(closed).toEqual(['alpha'])
  })

  it('refuses until email is set up, so every admin is always told', async () => {
    const ticket = await ticketFor(alpha)
    await test.owner.delete(providerSettings)
    expect(await takeDataFactors(as(ann), alpha)).toEqual({ twoFactor: true, passkey: false, email: false, perDay: TAKE_DATA_PER_DAY })
    const refused = { code: 'CONFLICT', key: 'team.takeData.errors.emailNotSetUp' }
    await expect(confirmTakeData(as(ann), alpha, identity(annCookie), { password: PASSWORD, code: code(), options: { word: 'hello' } })).rejects.toMatchObject(refused)
    await expect(take(alpha, ticket)).rejects.toMatchObject(refused)
  })

  it('makes one of each kind at a time, gives the lease back when a stream ends or fails, and allows five a day', async () => {
    const first = await take(alpha, await ticketFor(alpha))
    await expect(take(alpha, await ticketFor(alpha))).rejects.toMatchObject({ code: 'CONFLICT', key: 'team.takeData.errors.running' })
    // Another kind is not held up.
    await drain((await take(beta, await ticketFor(beta))).body)
    await drain(first.body)

    const failing = kind('alpha', 'backups.download', true)
    await expect(drain((await take(failing, await ticketFor(failing))).body)).rejects.toThrow('changed on the way')
    expect(closed.at(-1)).toBe('alpha')
    for (let i = 2; i < TAKE_DATA_PER_DAY; i++) await drain((await take(alpha, await ticketFor(alpha))).body)
    await expect(take(alpha, await ticketFor(alpha))).rejects.toMatchObject({ code: 'RATE_LIMITED', key: 'team.takeData.errors.perDay' })
  })
})
