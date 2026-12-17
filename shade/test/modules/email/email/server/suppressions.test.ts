import '../../../../../modules/team/team/server/kept-data.ts'
import '../../../../../modules/team/team/server/alerts.ts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { EmailRejectedError, type EmailDriver, type SentEmail } from '../../../../../kernel/ports.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { listEmailLog, sendEmail, updateEmailSettings } from '../../../../../modules/email/email/server/email.ts'
import { blockEmailAddress, liftAfterLinkDelivery, listEmailSuppressions, recordSuppression, suppressedAmong, unblockEmailAddress, watchedSuppressionsSince } from '../../../../../modules/email/email/server/suppressions.ts'
import { personalDataSources } from '../../../../../features/privacy/server/privacy.ts'
import { retentionTargets } from '../../../../../features/retention/server/retention.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * Blocked addresses (decision 0013 points 22.2 to 22.5): what blocks an address and for how long, what still goes (mail with a
 * link), what `sendEmail` tells its caller, and the admin's list.
 */
describe('blocked addresses', () => {
  let test: TestDatabase
  let sent: string[][]
  let answer: () => SentEmail | undefined
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')
  const DAY = 24 * 60 * 60_000
  const at = (days: number) => new Date(Date.UTC(2026, 10, 1) + days * DAY)

  const mail: EmailDriver = {
    send: async (message) => {
      const result = answer()
      sent.push(message.to)
      return result
    }
  }
  const context = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, {
    actor: testActor(role),
    vault,
    mail
  })
  const settings = { driver: 'smtp' as const, fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } }

  beforeEach(async () => {
    test = await createTestDatabase()
    sent = []
    answer = () => undefined
    await updateEmailSettings(context(), settings)
  })
  afterEach(async () => {
    await test.drop()
  })

  it('blocks at once for a hard bounce or a complaint, and after three soft bounces within seven days, for seven days', async () => {
    expect(await recordSuppression(test.owner, { kind: 'hard', address: 'Gone@Example.org', source: 'smtp', code: '550' }, at(0))).toBe(true)
    expect([...await suppressedAmong(test, ['gone@example.org', 'ok@example.org'], at(0))]).toEqual(['gone@example.org'])

    // Soft: two do not block, the third within the week does, for seven days.
    for (const day of [0, 1]) expect(await recordSuppression(test.owner, { kind: 'soft', address: 'full@example.org', source: 'brevo' }, at(day))).toBe(false)
    expect(await recordSuppression(test.owner, { kind: 'soft', address: 'full@example.org', source: 'brevo' }, at(2))).toBe(true)
    expect((await suppressedAmong(test, ['full@example.org'], at(8))).size).toBe(1)
    expect((await suppressedAmong(test, ['full@example.org'], at(10))).size).toBe(0)
    // Spread out, they never add up.
    for (const day of [0, 8, 16]) expect(await recordSuppression(test.owner, { kind: 'soft', address: 'slow@example.org', source: 'brevo' }, at(day))).toBe(false)

    // A complaint is the strongest: a later bounce or soft bounce does not weaken it.
    await recordSuppression(test.owner, { kind: 'complaint', address: 'spam@example.org', source: 'brevo' }, at(0))
    await recordSuppression(test.owner, { kind: 'hard', address: 'spam@example.org', source: 'smtp' }, at(1))
    await recordSuppression(test.owner, { kind: 'soft', address: 'spam@example.org', source: 'brevo' }, at(2))
    const [row] = (await test.owner.select().from(tables.emailSuppressions)).filter(entry => entry.address === 'spam@example.org')
    expect(row).toMatchObject({ reason: 'complaint', source: 'brevo' })

    // A provider's long answer is never kept: only a short code.
    await recordSuppression(test.owner, { kind: 'hard', address: 'long@example.org', source: 'smtp', code: '550 5.1.1 <long@example.org>: user unknown' }, at(0))
    expect((await test.owner.select().from(tables.emailSuppressions)).find(entry => entry.address === 'long@example.org')!.code).toBeNull()
  })

  it('keeps the strongest of events for a new address that arrive at the same time, and counts every soft bounce', async () => {
    // An SMTP refusal and the hourly provider run report the same new address at once: the hard bounce is never lost.
    const addresses = Array.from({ length: 8 }, (_, index) => `race${index}@example.org`)
    await Promise.all(addresses.flatMap(address => [
      recordSuppression(test.owner, { kind: 'soft', address, source: 'brevo' }, at(0)),
      recordSuppression(test.owner, { kind: 'hard', address, source: 'smtp' }, at(0))
    ]))
    const rows = (await test.owner.select().from(tables.emailSuppressions)).filter(row => row.address.startsWith('race'))
    expect(rows.map(row => row.reason)).toEqual(addresses.map(() => 'hard'))
    // Three soft bounces at once block the address, as three in a row do.
    await Promise.all([0, 1, 2].map(() => recordSuppression(test.owner, { kind: 'soft', address: 'busy@example.org', source: 'brevo' }, at(0))))
    expect((await suppressedAmong(test, ['busy@example.org'], at(0))).size).toBe(1)
  })

  it('skips blocked addresses, still sends to the others, says who was skipped, and never throws for them', async () => {
    await recordSuppression(test.owner, { kind: 'hard', address: 'gone@example.org', source: 'smtp' })
    const result = await sendEmail(context(), { to: ['ann@example.org', 'Gone@example.org'], subject: 'Nieuw', text: 'x' }, { source: 'forms' })
    expect(result).toEqual({ sent: ['ann@example.org'], suppressed: ['Gone@example.org'], limited: false })
    expect(sent).toEqual([['ann@example.org']])
    const alone = await sendEmail(context(), { to: ['gone@example.org'], subject: 'Alleen', text: 'x' }, { source: 'forms' })
    expect(alone).toEqual({ sent: [], suppressed: ['gone@example.org'], limited: false })
    expect(sent).toHaveLength(1)
    const logged = await listEmailLog(context(), { status: 'suppressed' })
    expect(logged.items.map(item => item.subject).sort()).toEqual(['Alleen', 'Nieuw'])
  })

  it('always sends mail with a link, and its delivery lifts a bounce but never a complaint or a block', async () => {
    await recordSuppression(test.owner, { kind: 'hard', address: 'gone@example.org', source: 'smtp' })
    await recordSuppression(test.owner, { kind: 'complaint', address: 'spam@example.org', source: 'brevo' })
    const result = await sendEmail(context(), { to: ['gone@example.org', 'spam@example.org'], subject: 'Reset', text: 'link' }, { source: 'password-reset', link: true })
    expect(result.sent).toEqual(['gone@example.org', 'spam@example.org'])
    expect([...await suppressedAmong(test, ['gone@example.org', 'spam@example.org'])]).toEqual(['spam@example.org'])
    await liftAfterLinkDelivery(test.db, ['spam@example.org'])
    expect((await suppressedAmong(test, ['spam@example.org'])).size).toBe(1)
  })

  it('takes a mail server\'s permanent refusal as a hard bounce: blocked, not tried again; a refused recipient among others too', async () => {
    answer = () => {
      throw new EmailRejectedError(['nobody@example.org'], '550')
    }
    const refused = await sendEmail(context(), { to: ['nobody@example.org'], subject: 'Weg', text: 'x' }, { source: 'forms' })
    expect(refused).toEqual({ sent: [], suppressed: ['nobody@example.org'], limited: false })
    expect((await listEmailLog(context(), { status: 'bounced' })).items).toMatchObject([{ subject: 'Weg' }])
    expect(await runQueuedJobs(context())).toEqual([])
    expect((await suppressedAmong(test, ['nobody@example.org'])).size).toBe(1)

    answer = () => ({ messageId: '<id-1@example.org>', rejected: ['bad@example.org'] })
    const partly = await sendEmail(context(), { to: ['ann@example.org', 'bad@example.org'], subject: 'Deels', text: 'x' }, { source: 'forms' })
    expect(partly).toEqual({ sent: ['ann@example.org'], suppressed: ['bad@example.org'], limited: false })
    expect((await suppressedAmong(test, ['bad@example.org'])).size).toBe(1)
    const [entry] = (await test.owner.select().from(tables.emailLog)).filter(row => row.subject === 'Deels')
    expect(entry!.providerMessageId).toBe('<id-1@example.org>')

    // The test email is never tried again: its refusal is thrown, the address blocked and the bounce logged all the same.
    answer = () => {
      throw new EmailRejectedError(['admin@example.org'], '550')
    }
    await expect(sendEmail(context(), { to: ['admin@example.org'], subject: 'Proef', text: 'x' }, { source: 'test', retry: false })).rejects.toBeInstanceOf(EmailRejectedError)
    expect((await listEmailLog(context(), { status: 'bounced' })).items).toMatchObject([{ subject: 'Proef' }, { subject: 'Weg' }])
    expect((await suppressedAmong(test, ['admin@example.org'])).size).toBe(1)
  })

  it('lets admins list, block and unblock, audited by the entry\'s id and never the address', async () => {
    const blocked = await blockEmailAddress(context(), { address: 'Hand@Example.org' })
    expect(blocked).toMatchObject({ address: 'hand@example.org', reason: 'manual', source: 'admin', until: null })
    await recordSuppression(test.owner, { kind: 'soft', address: 'once@example.org', source: 'brevo' })
    // A soft bounce that does not block is not listed.
    expect((await listEmailSuppressions(context(), {})).items.map(item => item.address)).toEqual(['hand@example.org'])
    await unblockEmailAddress(context(), blocked.id)
    expect((await listEmailSuppressions(context(), {})).total).toBe(0)
    await expect(unblockEmailAddress(context(), blocked.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(unblockEmailAddress(context(), 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(blockEmailAddress(context('editor'), { address: 'x@example.org' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listEmailSuppressions(context('editor'), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const audit = (await test.owner.select().from(tables.auditLog)).filter(row => row.action === 'email.suppressions.update')
    expect(audit.map(row => [row.targetId, row.summary])).toEqual([[blocked.id, 'Blocked an email address'], [blocked.id, 'Unblocked an email address']])
    expect(JSON.stringify(audit)).not.toContain('hand@example.org')
  })

  it('is found, exported and erased with the address, kept 365 days by default, and the alert names who relies on it', async () => {
    await test.owner.insert(tables.teamMembers).values({ email: 'Ed@example.org', name: 'Ed', role: 'editor' })
    await recordSuppression(test.owner, { kind: 'complaint', address: 'ed@example.org', source: 'brevo' }, at(5))
    expect(await watchedSuppressionsSince(test, at(4), at(5))).toEqual(['the team member Ed'])
    expect(await watchedSuppressionsSince(test, at(6), at(6))).toEqual([])

    const source = personalDataSources().find(entry => entry.key === 'email-suppressions')!
    expect(await source.find(context(), 'ed@example.org', [], [])).toMatchObject([{ reason: 'complaint', source: 'brevo' }])
    expect(await source.erase!(context(), 'ed@example.org', [], [])).toBe(1)
    expect((await suppressedAmong(test, ['ed@example.org'])).size).toBe(0)

    expect(retentionTargets().find(kind => kind.key === 'email-suppressions')).toMatchObject({ defaultDays: 365, minDays: 30 })
  })
})
