import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { EmailRateLimitedError, type EmailDriver, type EmailEvent } from '../../../../kernel/ports.ts'
import { trace } from '../../../../kernel/trace.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createBrevoDriver } from '../../../../features/email/server/drivers/brevo.ts'
import { getEmailSettings, renewEmailWebhook, sendEmail, updateEmailSettings } from '../../../../features/email/server/email.ts'
import { checkEmailEvents, EMAIL_EVENTS_SCHEDULE, handleEmailWebhook } from '../../../../features/email/server/events.ts'
import { suppressedAmong } from '../../../../features/email/server/suppressions.ts'
import { runQueuedJobs } from '../../../../features/queue/server/queue.ts'
import { holdLock } from '../../../testing/locks.ts'

/*
 * Bounces and complaints from Brevo (decision 0010 point 29.1): the webhook only hints, Brevo's API confirms, soft bounces
 * come once an hour, and a 429 waits for Brevo's reset time.
 */
describe('Brevo driver: bounces and complaints', () => {
  const at = new Date('2026-11-11T12:00:00Z')
  function brevo(answers: Record<string, () => Response>) {
    const asked: string[] = []
    const driver = createBrevoDriver({
      apiKey: 'xkeysib-test',
      fetch: (async (url: string) => {
        asked.push(url)
        const path = new URL(url).pathname
        return (answers[path] ?? (() => new Response('{}', { status: 404 })))()
      }) as typeof fetch
    })
    return { driver, asked }
  }
  const json = (body: unknown, init: ResponseInit = {}) => () => new Response(JSON.stringify(body), init)

  it('keeps the message id of a sent mail', async () => {
    const { driver } = brevo({ '/v3/smtp/email': json({ messageId: '<abc@smtp-relay.mailin.fr>' }, { status: 201 }) })
    expect(await driver.send({ to: ['a@example.org'], subject: 's', text: 't', from: { name: 'n', address: 'n@example.org' } })).toEqual({ messageId: '<abc@smtp-relay.mailin.fr>' })
  })

  it('reads only the event, the address and the message id from the webhook, and nothing it does not know', () => {
    const { driver } = brevo({})
    expect(driver.parseEvent!({ 'event': 'hard_bounce', 'email': 'Gone@Example.org', 'message-id': '<abc>', 'reason': 'user unknown', 'subject': 'Private' })).toEqual({ kind: 'hard', address: 'gone@example.org', messageId: '<abc>' })
    expect(driver.parseEvent!({ event: 'spam', email: 'x@example.org' })).toEqual({ kind: 'complaint', address: 'x@example.org' })
    expect(driver.parseEvent!({ event: 'delivered', email: 'x@example.org' })).toBeNull()
    expect(driver.parseEvent!('not json')).toBeNull()
    expect(driver.parseEvent!({ event: 'hard_bounce' })).toBeNull()
  })

  it('confirms a hard bounce or complaint with the blocked list, soft bounces from the events, and passes on a 429', async () => {
    const { driver, asked } = brevo({
      '/v3/smtp/blockedContacts': json({ contacts: [
        { email: 'Gone@example.org', reason: { code: 'hardBounce' }, blockedAt: '2026-11-11T11:00:00Z' },
        { email: 'spam@example.org', reason: { code: 'contactFlaggedAsSpam' }, blockedAt: '2026-11-11T11:30:00Z' },
        { email: 'left@example.org', reason: { code: 'unsubscribedViaApi' }, blockedAt: '2026-11-11T11:30:00Z' },
        { email: 'old@example.org', reason: { code: 'hardBounce' }, blockedAt: '2026-11-01T11:30:00Z' }
      ] }),
      '/v3/smtp/statistics/events': json({ events: [{ email: 'full@example.org', date: '2026-11-11T11:45:00Z', messageId: '<m1>', event: 'softBounces' }] })
    })
    expect(await driver.confirmEvent!({ kind: 'hard', address: 'gone@example.org' }, at)).toBe(true)
    expect(await driver.confirmEvent!({ kind: 'complaint', address: 'gone@example.org' }, at)).toBe(false)
    expect(await driver.confirmEvent!({ kind: 'hard', address: 'forged@example.org' }, at)).toBe(false)
    // A soft bounce is never confirmed one by one.
    const before = asked.length
    expect(await driver.confirmEvent!({ kind: 'soft', address: 'full@example.org' }, at)).toBe(false)
    expect(asked).toHaveLength(before)

    expect(await driver.recentEvents!(new Date('2026-11-11T10:00:00Z'), at)).toEqual([
      { kind: 'soft', address: 'full@example.org', messageId: '<m1>' },
      { kind: 'hard', address: 'gone@example.org' },
      { kind: 'complaint', address: 'spam@example.org' }
    ])

    const limited = brevo({ '/v3/smtp/blockedContacts': () => new Response('{}', { status: 429, headers: { 'x-sib-ratelimit-reset': '42' } }) })
    await expect(limited.driver.confirmEvent!({ kind: 'hard', address: 'gone@example.org' }, at)).rejects.toMatchObject({ name: 'EmailRateLimitedError', retryAfterMs: 42_000 })
  })
})

describe.skipIf(!TEST_DATABASE_URL)('the webhook, its confirmation and the hourly run', () => {
  let test: TestDatabase
  let ports: ReturnType<typeof memoryCoordination>
  /** What Brevo says happened. */
  let confirmed: EmailEvent[]
  let limited: number
  /** What Brevo's events call fails with, if anything. */
  let failing: Error | null
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  const mail: EmailDriver = {
    send: async message => ({ messageId: `<${message.subject}>` }),
    parseEvent: body => createBrevoDriver({ apiKey: 'x' }).parseEvent!(body),
    confirmEvent: async (event) => {
      if (limited > 0) {
        limited--
        throw new EmailRateLimitedError(30_000)
      }
      return confirmed.some(found => found.address === event.address && found.kind === event.kind)
    },
    recentEvents: async () => {
      if (failing) throw failing
      return confirmed
    }
  }
  const context = (): ServiceContext => ({
    db: test.db, log, trace, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }, hooks: noopHooks, vault, mail,
    cache: ports.cache, messages: ports.messages, userUrl: 'https://www.example.org'
  })
  let token = ''

  beforeEach(async () => {
    test = await createTestDatabase()
    ports = memoryCoordination(manualClock(Date.now()))
    confirmed = []
    limited = 0
    failing = null
    const view = await updateEmailSettings(context(), { driver: 'brevo', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: '', port: 587, secure: false, username: '' }, brevoApiKey: 'xkeysib' })
    token = view.webhook!.address!.split('/').at(-1)!
  })
  afterEach(async () => {
    await test.drop()
  })

  it('shows the webhook address once, keeps it sealed, and a new one replaces it', async () => {
    const [row] = await test.db.select().from(tables.providerSettings)
    expect(JSON.stringify(row)).not.toContain(token)
    expect((await getEmailSettings(context())).webhook).toEqual({ set: true, address: null, eventLately: false })
    const renewed = await renewEmailWebhook(context())
    expect(renewed.webhook!.address).toMatch(/^https:\/\/www\.example\.org\/api\/v1\/user\/email\/events\/[\w-]+$/)
    await expect(handleEmailWebhook(context(), token, { event: 'hard_bounce', email: 'a@example.org' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('keeps a settings change saved while a new webhook address is made (the concurrency pass)', async () => {
    const brevoSettings = { driver: 'brevo' as const, fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: '', port: 587, secure: false, username: '' } }
    // The save comes first to the email row's lock, the renewal second, having read the settings: the save commits first.
    const lock = await holdLock(test.db, 'provider:email')
    const saved = updateEmailSettings(context(), { ...brevoSettings, fromName: 'Nieuwe naam' })
    await lock.waiting(1)
    const renewed = renewEmailWebhook(context())
    await lock.waiting(2)
    await lock.release()
    await Promise.all([saved, renewed])
    expect((await getEmailSettings(context())).settings).toMatchObject({ fromName: 'Nieuwe naam' })
  })

  it('makes one webhook address when two saves choose Brevo at the same moment (the concurrency pass)', async () => {
    await test.db.delete(tables.providerSettings)
    const brevo = { driver: 'brevo' as const, fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: '', port: 587, secure: false, username: '' }, brevoApiKey: 'xkeysib' }
    // Both saves start before either stored a token, lined up at the providers' lock.
    const lock = await holdLock(test.db, 'providers')
    const saves = [updateEmailSettings(context(), brevo), updateEmailSettings(context(), brevo)]
    await lock.waiting(2)
    await lock.release()
    const views = await Promise.all(saves)
    // One of them made the address and shows it; the other found it made and shows none, so no shown address is dead.
    const shown = views.map(view => view.webhook?.address).filter(Boolean) as string[]
    expect(shown).toHaveLength(1)
    // The address shown is the one stored: a wrong token would be NOT_FOUND.
    await handleEmailWebhook(context(), shown[0]!.split('/').at(-1)!, { event: 'delivered', email: 'a@example.org' })
  })

  it('refuses a wrong token, drops what Brevo does not confirm, and records what it does, moving the log entry', async () => {
    await expect(handleEmailWebhook(context(), 'wrong', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await sendEmail(context(), { to: ['gone@example.org'], subject: 'Hallo', text: 'x' }, { source: 'forms' })

    // A forged event: Brevo knows nothing of it.
    await handleEmailWebhook(context(), token, { 'event': 'hard_bounce', 'email': 'gone@example.org', 'message-id': '<Hallo>' })
    await runQueuedJobs(context())
    expect((await suppressedAmong(test.db, ['gone@example.org'])).size).toBe(0)

    confirmed = [{ kind: 'hard', address: 'gone@example.org' }]
    await handleEmailWebhook(context(), token, { 'event': 'hard_bounce', 'email': 'gone@example.org', 'message-id': '<Hallo>' })
    await runQueuedJobs(context())
    expect((await suppressedAmong(test.db, ['gone@example.org'])).size).toBe(1)
    expect((await test.db.select().from(tables.emailLog)).map(row => row.status)).toEqual(['bounced'])
    expect((await getEmailSettings(context())).webhook!.eventLately).toBe(true)
  })

  it('waits for Brevo\'s reset time on a 429, then confirms', async () => {
    confirmed = [{ kind: 'complaint', address: 'spam@example.org' }]
    limited = 1
    await handleEmailWebhook(context(), token, { event: 'spam', email: 'spam@example.org' })
    await runQueuedJobs(context())
    expect((await suppressedAmong(test.db, ['spam@example.org'])).size).toBe(0)
    // The same confirmation waits 30 seconds, then goes.
    await runQueuedJobs(context(), 1, new Date(Date.now() + 31_000))
    expect((await suppressedAmong(test.db, ['spam@example.org'])).size).toBe(1)
  })

  it('leaves soft bounces to the hourly run, which reads them with the blocked list as a backstop', async () => {
    await handleEmailWebhook(context(), token, { event: 'soft_bounce', email: 'full@example.org' })
    expect(await runQueuedJobs(context())).toEqual([])
    confirmed = [...[1, 2, 3].map((): EmailEvent => ({ kind: 'soft', address: 'full@example.org' })), { kind: 'hard', address: 'missed@example.org' }]
    expect(await checkEmailEvents(context())).toBe(4)
    expect([...await suppressedAmong(test.db, ['full@example.org', 'missed@example.org'])].sort()).toEqual(['full@example.org', 'missed@example.org'])
  })

  it('tries the hourly run again next hour when Brevo asks to wait, and fails it for anything else', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      failing = new EmailRateLimitedError(60_000)
      await expect(EMAIL_EVENTS_SCHEDULE.run(context())).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalledWith('Brevo asked to wait; the bounces are read again next hour')
      failing = new Error('Brevo is down')
      await expect(EMAIL_EVENTS_SCHEDULE.run(context())).rejects.toThrow('Brevo is down')
    } finally {
      warn.mockRestore()
    }
  })
})
