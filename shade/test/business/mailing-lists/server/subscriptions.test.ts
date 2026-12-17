// Accounts tells email which language an editor chose (registered at load, as in the API).
import '../../../../modules/team/team/server/kept-data.ts'
import { and, eq, getTableColumns } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// The capability check the API runs (a module without `email` is refused), as the module manager registers it.
import '../../../../modules/packages/packages/server/capabilities.ts'
import { loadModules } from '../../../../exports/installed-all.ts'
import { asModule, type ServiceContext } from '../../../../kernel/context.ts'
import { setInstalledModuleSwitch } from '../../../../kernel/modules/switch.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { contactEmail, contactIdOf, findOrAddContacts } from '../../../../modules/contacts/contacts/server/index.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createVault } from '../../../../kernel/vault.ts'
import type { EmailDriver } from '../../../../modules/email/email/server/drivers/types.ts'
import { sendEmail, updateEmailSettings } from '../../../../modules/email/email/server/email.ts'
import { BULK_PER_DAY, CONFIRM_COOLDOWN_MS, CONFIRMS_PER_HOUR, CONFIRM_TTL_MS, confirmBulkSubscription, requestBulkSubscription, sendBulkEmail, unsubscribeBulk } from '../../../../modules/business/mailing-lists/server/subscriptions.ts'
import { recordSuppression } from '../../../../modules/email/email/server/suppressions.ts'
import { runQueuedJobs } from '../../../../kernel/queue/queue.ts'
import { setLimits } from '../../../../modules/operations/limits/server/limits.ts'
import { personalDataSources } from '../../../../features/privacy/server/privacy.ts'
import { testContext } from '../../../testing/context.ts'

const subs = tables.mailingListSubscriptions
/** A subscription with its contact's address, as the tests read it. */
const withAddress = { ...getTableColumns(subs), address: contactEmail(subs.contactId) }

/*
 * Bulk mail rules (decision 0013 point 24, batch C4): double opt-in with proof, List-Unsubscribe with one click,
 * suppression per list, and the wall between bulk and transactional mail. The probe module's HTTP flow is in
 * apps/api/test/http/controllers/plugins.newsletter.test.ts.
 */

const URLS = { confirmUrl: 'https://example.org/api/v1/account/newsletter/confirm', unsubscribeUrl: 'https://example.org/api/v1/account/newsletter/unsubscribe' }
const CONSENT = 'I want the launch announcements. I can unsubscribe at any time.'

describe('bulk mail rules', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]
  let failWith: string | null
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeEach(async () => {
    test = await createTestDatabase()
    sent = []
    failWith = null
    await loadModules([
      { name: 'news', version: '1.0.0', description: 'Has a list', capabilities: { email: {} } },
      { name: 'other', version: '1.0.0', description: 'Has a list too', capabilities: { email: {} } },
      { name: 'quiet', version: '1.0.0', description: 'Sends none' }
    ], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch(['news', 'other', 'quiet'], ['news', 'other', 'quiet'])
    await updateEmailSettings(base(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' }, smtpPassword: 'geheim123' })
  })
  afterEach(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch([], [])
    setLimits()
    await test.drop()
  })

  const base = (): ServiceContext => testContext(test.db, {
    vault,
    mail: {
      send: async (message) => {
        if (failWith) throw new Error(failWith)
        sent.push(message)
      }
    }
  })
  const as = (plugin: string) => asModule(base(), plugin)
  const news = () => as('news')

  const signUp = (address: string, list = 'launch', ctx = news(), now = new Date()) => requestBulkSubscription(ctx, {
    list, address, consentText: CONSENT, source: '/newsletter', confirmUrl: URLS.confirmUrl,
    subject: 'Please confirm', text: 'Confirm here: {confirmUrl}\n'
  }, now)
  const confirmTokenOf = (message: { text: string }) => new URL(/https:\S+/.exec(message.text)![0]).searchParams.get('token')!
  const rowOf = async (address: string, list = 'launch', plugin = 'news') => (await test.owner.select(withAddress).from(subs)
    .where(and(eq(subs.module, plugin), eq(subs.list, list), eq(contactEmail(subs.contactId), address))))[0]!
  const bulk = (to: string, list = 'launch', ctx = news()) => sendBulkEmail(ctx, { list, to, subject: 'Launch day', text: 'We are live.', language: 'en', unsubscribeUrl: URLS.unsubscribeUrl })
  /** A subscriber who went through the whole double opt-in. */
  async function subscribe(address: string, list = 'launch', ctx = news()) {
    await signUp(address, list, ctx)
    await confirmBulkSubscription(ctx, { token: confirmTokenOf(sent.at(-1)!) })
    sent = []
  }

  it('keeps a sign-up pending, with its proof, until the person follows the link in the confirmation mail', async () => {
    const before = new Date()
    expect(await signUp('Ann@Example.org')).toEqual({ status: 'sent' })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.to).toEqual(['ann@example.org'])
    expect(sent[0]!.text).not.toContain('{confirmUrl}')
    expect(sent[0]!.headers).toBeUndefined()
    const pending = await rowOf('ann@example.org')
    expect(pending).toMatchObject({ status: 'pending', consentText: CONSENT, source: '/newsletter', confirmedAt: null })
    // The list keeps the person's contact (decision 0002 point 21.1), unconfirmed until they follow the link.
    const [contact] = await test.owner.select().from(tables.contacts).where(eq(tables.contacts.id, pending.contactId))
    expect(contact).toMatchObject({ email: 'ann@example.org', confirmedAt: null })
    expect(pending.requestedAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000)
    // The token is only in the mail: the database keeps its hash.
    expect(JSON.stringify(pending)).not.toContain(confirmTokenOf(sent[0]!))

    // Nothing from the list before the confirmation.
    expect(await bulk('ann@example.org')).toEqual({ sent: false, reason: 'not-subscribed' })
    expect(sent).toHaveLength(1)

    expect(await confirmBulkSubscription(news(), { token: confirmTokenOf(sent[0]!) })).toEqual({ list: 'launch', address: 'ann@example.org', contactId: pending.contactId })
    const confirmed = await rowOf('ann@example.org')
    // Following the link proved the address: the contact is confirmed too (decision 0002 point 24).
    const [proved] = await test.owner.select().from(tables.contacts).where(eq(tables.contacts.id, pending.contactId))
    expect(proved!.confirmedAt).toBeInstanceOf(Date)
    expect(confirmed).toMatchObject({ status: 'confirmed', consentText: CONSENT })
    expect(confirmed.confirmedAt).toBeInstanceOf(Date)
    // Following the link again changes nothing.
    await confirmBulkSubscription(news(), { token: confirmTokenOf(sent[0]!) })
    expect((await rowOf('ann@example.org')).confirmedAt).toEqual(confirmed.confirmedAt)
    expect(await signUp('ann@example.org')).toEqual({ status: 'already' })
  })

  it('refuses a confirmation that is wrong, expired, from a link of another plugin, or from before the person left', async () => {
    const start = new Date()
    await signUp('ann@example.org', 'launch', news(), start)
    const token = confirmTokenOf(sent[0]!)
    await expect(confirmBulkSubscription(news(), { token: 'x'.repeat(43) })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(confirmBulkSubscription(as('other'), { token })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(confirmBulkSubscription(news(), { token }, new Date(start.getTime() + CONFIRM_TTL_MS + 1000))).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await rowOf('ann@example.org')).status).toBe('pending')

    await confirmBulkSubscription(news(), { token })
    const { unsubscribeToken } = await rowOf('ann@example.org')
    await unsubscribeBulk(news(), { token: unsubscribeToken })
    // The old confirmation link must not join the person again.
    await expect(confirmBulkSubscription(news(), { token })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await rowOf('ann@example.org')).status).toBe('unsubscribed')
  })

  it('sends a list\'s mail with the one-click unsubscribe headers (RFC 8058) and a footer, logged as bulk', async () => {
    await subscribe('ann@example.org')
    expect(await bulk('Ann@example.org')).toEqual({ sent: true })
    const { unsubscribeToken } = await rowOf('ann@example.org')
    const link = `${URLS.unsubscribeUrl}?token=${unsubscribeToken}`
    expect(sent).toHaveLength(1)
    expect(sent[0]!.to).toEqual(['ann@example.org'])
    expect(sent[0]!.headers).toEqual({ 'List-Unsubscribe': `<${link}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'Precedence': 'bulk' })
    expect(sent[0]!.text).toBe(`We are live.\n\n--\nYou receive this email because you subscribed. Unsubscribe: ${link}`)
    expect(await test.owner.select({ kind: tables.emailLog.kind, source: tables.emailLog.source, status: tables.emailLog.status }).from(tables.emailLog))
      .toEqual([{ kind: 'transactional', source: 'news', status: 'sent' }, { kind: 'bulk', source: 'news', status: 'sent' }])
    // Left out, the footer is in the site's default language (Dutch in these tests); or Dutch on request.
    await sendBulkEmail(news(), { list: 'launch', to: 'ann@example.org', subject: 'Lancering', text: 'We zijn live.', unsubscribeUrl: URLS.unsubscribeUrl })
    expect(sent.at(-1)!.text).toContain('Afmelden: ')
    await sendBulkEmail(news(), { list: 'launch', to: 'ann@example.org', subject: 'Lancering', text: 'We zijn live.', language: 'nl', unsubscribeUrl: URLS.unsubscribeUrl })
    expect(sent.at(-1)!.text).toContain('Afmelden: ')
    // A language without a footer text (German here) takes the site's default language's (Dutch here), else English; it is accepted as any content language.
    await sendBulkEmail(news(), { list: 'launch', to: 'ann@example.org', subject: 'Live', text: 'Wir sind live.', language: 'de', unsubscribeUrl: URLS.unsubscribeUrl })
    expect(sent.at(-1)!.text).toContain('Afmelden: ')
    await expect(sendBulkEmail(news(), { list: 'launch', to: 'ann@example.org', subject: 'Live', text: 'x', language: 'Deutsch', unsubscribeUrl: URLS.unsubscribeUrl })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('unsubscribes with one click, only that list and that address, and stops the mail', async () => {
    await subscribe('ann@example.org')
    await subscribe('ann@example.org', 'offers')
    await subscribe('bob@example.org')
    const { unsubscribeToken } = await rowOf('ann@example.org')
    expect(await unsubscribeBulk(news(), { token: unsubscribeToken, via: 'one-click' })).toEqual({ list: 'launch', address: 'ann@example.org', contactId: expect.any(String) })
    expect(await rowOf('ann@example.org')).toMatchObject({ status: 'unsubscribed', endedBy: 'one-click' })
    expect(await bulk('ann@example.org')).toEqual({ sent: false, reason: 'not-subscribed' })
    // Leaving twice is fine; other lists and other people stay.
    await unsubscribeBulk(news(), { token: unsubscribeToken })
    expect((await rowOf('ann@example.org')).endedBy).toBe('one-click')
    expect((await rowOf('ann@example.org', 'offers')).status).toBe('confirmed')
    expect((await rowOf('bob@example.org')).status).toBe('confirmed')
    expect(await bulk('bob@example.org')).toEqual({ sent: true })
    // A forged or another module's token opens nothing.
    await expect(unsubscribeBulk(news(), { token: 'y'.repeat(43) })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(unsubscribeBulk(as('other'), { token: (await rowOf('bob@example.org')).unsubscribeToken })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await rowOf('bob@example.org')).status).toBe('confirmed')
  })

  it('keeps lists apart per plugin: the same address on another module\'s list is another subscription', async () => {
    await subscribe('ann@example.org')
    expect(await bulk('ann@example.org', 'launch', as('other'))).toEqual({ sent: false, reason: 'not-subscribed' })
  })

  it('never mails a bounced or complaining address again on any list, and refuses its sign-ups', async () => {
    await subscribe('ann@example.org')
    await subscribe('ann@example.org', 'offers')
    await subscribe('bob@example.org')
    await recordSuppression(test.owner, { kind: 'hard', address: 'ann@example.org', source: 'smtp' })
    await recordSuppression(test.owner, { kind: 'complaint', address: 'bob@example.org', source: 'brevo' })
    expect(await rowOf('ann@example.org')).toMatchObject({ status: 'bounced', endedBy: 'bounce' })
    expect((await rowOf('ann@example.org', 'offers')).status).toBe('bounced')
    expect(await rowOf('bob@example.org')).toMatchObject({ status: 'complained', endedBy: 'complaint' })
    expect(await bulk('ann@example.org')).toEqual({ sent: false, reason: 'not-subscribed' })
    expect(await bulk('bob@example.org')).toEqual({ sent: false, reason: 'not-subscribed' })
    // Signing up again does nothing while the block stands: no mail, no change.
    expect(await signUp('ann@example.org')).toEqual({ status: 'blocked' })
    expect(sent).toEqual([])
    expect((await rowOf('ann@example.org')).status).toBe('bounced')
  })

  it('does not send to a confirmed address an admin blocked meanwhile', async () => {
    await subscribe('ann@example.org')
    await test.owner.insert(tables.emailSuppressions).values({ address: 'ann@example.org', reason: 'manual', source: 'admin' })
    expect(await bulk('ann@example.org')).toEqual({ sent: false, reason: 'suppressed' })
    expect(sent).toEqual([])
  })

  it('lets a person who left join again, but only through a new confirmation, and never mails them before it', async () => {
    await subscribe('ann@example.org')
    await unsubscribeBulk(news(), { token: (await rowOf('ann@example.org')).unsubscribeToken })
    const { unsubscribeToken } = await rowOf('ann@example.org')
    expect(await signUp('ann@example.org', 'launch', news(), new Date(Date.now() + CONFIRM_COOLDOWN_MS + 1000))).toEqual({ status: 'sent' })
    expect(await rowOf('ann@example.org')).toMatchObject({ status: 'pending', unsubscribeToken, endedBy: null })
    expect(await bulk('ann@example.org')).toEqual({ sent: false, reason: 'not-subscribed' })
    await confirmBulkSubscription(news(), { token: confirmTokenOf(sent.at(-1)!) })
    expect(await bulk('ann@example.org')).toEqual({ sent: true })
  })

  it('sends one confirmation an hour per subscription and a few hundred per plugin, so sign-ups cannot fill an inbox', async () => {
    const start = new Date()
    expect(await signUp('victim@example.org', 'launch', news(), start)).toEqual({ status: 'sent' })
    for (let i = 0; i < 20; i++) expect(await signUp('victim@example.org', 'launch', news(), new Date(start.getTime() + i * 1000))).toEqual({ status: 'cooldown' })
    expect(sent).toHaveLength(1)
    expect(await signUp('victim@example.org', 'launch', news(), new Date(start.getTime() + CONFIRM_COOLDOWN_MS + 1000))).toEqual({ status: 'sent' })

    const fill = await findOrAddContacts(test, Array.from({ length: CONFIRMS_PER_HOUR }, (_, i) => `fill${i}@example.org`))
    await test.owner.insert(subs).values(Array.from({ length: CONFIRMS_PER_HOUR }, (_, i) => ({
      module: 'news', list: 'launch', contactId: fill.get(`fill${i}@example.org`)!, status: 'pending', consentText: CONSENT, unsubscribeToken: `fill-token-${i}`, confirmSentAt: new Date(start.getTime() + CONFIRM_COOLDOWN_MS)
    })))
    sent = []
    expect(await signUp('new@example.org', 'launch', news(), new Date(start.getTime() + CONFIRM_COOLDOWN_MS + 2000))).toEqual({ status: 'limited' })
    expect(sent).toEqual([])
    // Another module has its own allowance.
    expect(await signUp('new@example.org', 'launch', as('other'), new Date(start.getTime() + CONFIRM_COOLDOWN_MS + 2000))).toEqual({ status: 'sent' })
  })

  it('keeps bulk mail out of the day\'s limit, so a confirmation of an order still goes', async () => {
    for (let i = 0; i < 5; i++) await subscribe(`reader${i}@example.org`)
    // The five confirmation mails above count (transactional); five bulk mails more would not.
    setLimits({ 'emails-per-day': 6 })
    for (let i = 0; i < 5; i++) expect(await bulk(`reader${i}@example.org`)).toEqual({ sent: true })
    sent = []
    const order = await sendEmail(as('other'), { to: ['ann@example.org'], subject: 'Your order', text: 'Thanks' })
    expect(order).toEqual({ sent: ['ann@example.org'], suppressed: [], limited: false })
    expect(sent.map(message => message.subject)).toEqual(['Your order'])
  })

  it('has its own cap per plugin, which another module\'s mail and transactional mail never feel', async () => {
    await subscribe('ann@example.org')
    await test.owner.insert(tables.emailLog).values(Array.from({ length: BULK_PER_DAY }, () => ({ to: ['x@example.org'], subject: 'Old', source: 'news', status: 'sent', kind: 'bulk' })))
    expect(await bulk('ann@example.org')).toEqual({ sent: false, reason: 'limited' })
    expect((await sendEmail(news(), { to: ['ann@example.org'], subject: 'Your order', text: 'Thanks' })).sent).toEqual(['ann@example.org'])
  })

  it('checks again when a failed bulk mail is tried again: someone who left meanwhile gets nothing', async () => {
    await subscribe('ann@example.org')
    failWith = 'Connection refused'
    expect(await bulk('ann@example.org')).toEqual({ sent: true })
    expect(await test.owner.select({ status: tables.emailLog.status, kind: tables.emailLog.kind }).from(tables.emailLog).where(eq(tables.emailLog.status, 'retrying'))).toEqual([{ status: 'retrying', kind: 'bulk' }])
    await unsubscribeBulk(news(), { token: (await rowOf('ann@example.org')).unsubscribeToken })
    failWith = null
    sent = []
    await runQueuedJobs(base(), 1)
    expect(sent).toEqual([])
    expect(await test.owner.select({ status: tables.emailLog.status }).from(tables.emailLog).where(eq(tables.emailLog.kind, 'bulk'))).toEqual([{ status: 'suppressed' }])
  })

  it('keeps the headers on a retry for someone still subscribed', async () => {
    await subscribe('ann@example.org')
    failWith = 'Connection refused'
    await bulk('ann@example.org')
    failWith = null
    sent = []
    await runQueuedJobs(base(), 1)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })

  it('is for plugins with the email capability only, with https links, and a placeholder in the confirmation text', async () => {
    await expect(signUp('ann@example.org', 'launch', base())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(signUp('ann@example.org', 'launch', as('quiet'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(bulk('ann@example.org', 'launch', as('quiet'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(requestBulkSubscription(news(), { list: 'launch', address: 'ann@example.org', consentText: CONSENT, confirmUrl: 'http://example.org/c', subject: 'x', text: 'Confirm: {confirmUrl}' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(requestBulkSubscription(news(), { list: 'launch', address: 'ann@example.org', consentText: CONSENT, confirmUrl: URLS.confirmUrl, subject: 'x', text: 'No link here' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(requestBulkSubscription(news(), { list: 'Launch List', address: 'ann@example.org', consentText: CONSENT, confirmUrl: URLS.confirmUrl, subject: 'x', text: '{confirmUrl}' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(requestBulkSubscription(news(), { list: 'launch', address: 'ann@example.org', consentText: '  ', confirmUrl: URLS.confirmUrl, subject: 'x', text: '{confirmUrl}' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sendBulkEmail(news(), { list: 'launch', to: 'ann@example.org', subject: 'x', text: 'y', unsubscribeUrl: 'http://example.org/u' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A development address is fine over http.
    await subscribe('ann@example.org')
    expect(await sendBulkEmail(news(), { list: 'launch', to: 'ann@example.org', subject: 'x', text: 'y', unsubscribeUrl: 'http://localhost:4000/u' })).toEqual({ sent: true })
  })

  it('cannot be reached through sendEmail: a module cannot add headers or call a mail bulk itself', async () => {
    await sendEmail(news(), { to: ['ann@example.org'], subject: 'Hi', text: 'x', headers: { 'List-Unsubscribe': '<https://evil.example>' } } as never).catch(() => null)
    expect(sent.every(message => message.headers === undefined)).toBe(true)
  })

  it('finds and erases a person\'s subscriptions with the person,', async () => {
    await subscribe('ann@example.org')
    await signUp('bob@example.org')
    const source = personalDataSources().find(entry => entry.key === 'mailing-lists')!
    const ann = [(await contactIdOf(test, 'ann@example.org'))!]
    expect(JSON.stringify(await source.find(base(), 'ann@example.org', [], ann))).toContain(CONSENT)
    expect(await source.erase!(base(), 'ann@example.org', [], ann)).toBe(1)
    expect(await test.owner.select(withAddress).from(subs).where(eq(contactEmail(subs.contactId), 'ann@example.org'))).toEqual([])
    expect(await test.owner.select(withAddress).from(subs)).toHaveLength(1)
  })
})
