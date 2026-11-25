import { eq, getTableColumns } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// The capability check the API runs (a plugin without `email` is refused), as the plugin manager registers it.
import '../../../../features/plugin-manager/server/capabilities.ts'
import { loadPlugins } from '../../../../exports/plugins-all.ts'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { contactEmail, contactIdOf, findOrAddContacts } from '../../../../business/contacts/server/index.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createVault, type Vault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
import { confirmBulkSubscription, importBulkSubscribers, requestBulkSubscription, sendBulkEmail, unsubscribeBulk } from '../../../../business/mailing-lists/server/subscriptions.ts'
import { objectedAmong, OBJECTIONS_ROW } from '../../../../features/email/server/objections.ts'
import { recordSuppression } from '../../../../features/email/server/suppressions.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { rotateSecrets } from '../../../../features/plugin-manager/server/secrets-rotation.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const subs = tables.mailingListSubscriptions
/** A subscription with its contact's address, as the tests read it. */
const withAddress = { ...getTableColumns(subs), address: contactEmail(subs.contactId) }

/*
 * An erased person's objection to list mail (GDPR Art. 21(3), decision 0010 point 31.6): erasing someone who left a
 * list keeps a keyed hash of the address only, which every bulk send, a retry and an import respect, until the person
 * confirms a new sign-up themselves; and the key survives a rotation of APP_SECRET.
 */

const URLS = { confirmUrl: 'https://example.org/api/v1/account/newsletter/confirm', unsubscribeUrl: 'https://example.org/api/v1/account/newsletter/unsubscribe' }
const CONSENT = 'I want the launch announcements. I can unsubscribe at any time.'
const OLD_SECRET = 'a-test-secret-that-is-long-enough-to-use'
const NEW_SECRET = 'another-test-secret-long-enough-to-use-too'

describe('erased people\'s objections to list mail', () => {
  let test: TestDatabase
  let sent: { to: string[], text: string }[]
  let vault: Vault

  beforeEach(async () => {
    test = await createTestDatabase()
    sent = []
    vault = createVault(OLD_SECRET, 'shade:plugin-settings')
    await loadPlugins([
      { name: 'news', version: '1.0.0', description: 'Has a list', capabilities: { email: {} } },
      { name: 'other', version: '1.0.0', description: 'Has a list too', capabilities: { email: {} } }
    ], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch(['news', 'other'], ['news', 'other'])
    await updateEmailSettings(base(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' }, smtpPassword: 'geheim123' })
  })
  afterEach(async () => {
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch([], [])
    await test.drop()
  })

  const base = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    vault,
    mail: { send: async (message) => {
      sent.push(message)
    } }
  })
  const news = () => asPlugin(base(), 'news')
  const signUp = (address: string, ctx = news()) => requestBulkSubscription(ctx, {
    list: 'launch', address, consentText: CONSENT, confirmUrl: URLS.confirmUrl, subject: 'Please confirm', text: 'Confirm here: {confirmUrl}\n'
  })
  const confirmLast = (ctx = news()) => confirmBulkSubscription(ctx, { token: new URL(/https:\S+/.exec(sent.at(-1)!.text)![0]).searchParams.get('token')! })
  const bulk = (to: string, ctx = news()) => sendBulkEmail(ctx, { list: 'launch', to, subject: 'Launch day', text: 'We are live.', unsubscribeUrl: URLS.unsubscribeUrl })
  const importing = (addresses: string[], ctx = news()) => importBulkSubscribers(ctx, { list: 'launch', addresses, consentText: CONSENT, source: 'Old mailing tool' })
  async function leave(address: string) {
    await signUp(address)
    await confirmLast()
    const [row] = await test.db.select(withAddress).from(subs).where(eq(contactEmail(subs.contactId), address))
    await unsubscribeBulk(news(), { token: row!.unsubscribeToken })
  }
  const objections = () => test.db.select().from(tables.emailObjections)

  it('keeps only a keyed hash when a person who unsubscribed is erased, and refuses to import them again', async () => {
    await leave('ann@example.org')
    const erased = await erasePersonalData(base(), { email: 'ann@example.org' })
    expect(erased.kept['mailing-lists']).toBe(1)
    // The subscriptions went first, so the contact went too (decision 0055 point 7.1).
    expect(await contactIdOf(test.db, 'ann@example.org')).toBeNull()
    expect(await test.db.select(withAddress).from(subs)).toEqual([])

    // One row, a 64-character hash and a time: no address, list or plugin, in any form.
    const rows = await objections()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.addressHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(rows)).not.toMatch(/ann|example|launch|news/i)
    // The key is sealed in core's state, never stored in the clear.
    const [state] = await test.db.select().from(tables.providerSettings).where(eq(tables.providerSettings.name, OBJECTIONS_ROW))
    expect(state!.secrets.hashKey).toMatch(/^v2\./)

    expect(await importing(['Ann@Example.org', 'bob@example.org'])).toEqual({ imported: 1, already: 0, left: 0, blocked: 0, objected: 1 })
    expect(await bulk('ann@example.org')).toEqual({ sent: false, reason: 'not-subscribed' })
    expect(await bulk('bob@example.org')).toEqual({ sent: true })

    // The person's lookup says the objection is kept, without the hash.
    const found = await findPersonalData(base(), { email: 'ann@example.org' })
    const kind = found.kinds.find(entry => entry.key === 'mailing-lists')!
    expect(kind.records).toHaveLength(1)
    expect(JSON.stringify(kind.records)).not.toContain(rows[0]!.addressHash)
  })

  it('refuses a send even if a confirmed row came back for an objected address', async () => {
    await leave('ann@example.org')
    await erasePersonalData(base(), { email: 'ann@example.org' })
    const [ann] = (await findOrAddContacts(test.db, ['ann@example.org'])).values()
    await test.db.insert(subs).values({ plugin: 'news', list: 'launch', contactId: ann!, status: 'confirmed', consentText: CONSENT, confirmedAt: new Date(), unsubscribeToken: 'x'.repeat(43) })
    expect(await bulk('ann@example.org')).toEqual({ sent: false, reason: 'suppressed' })
    expect(sent.filter(message => message.to.includes('ann@example.org') && message.text.includes('We are live'))).toEqual([])
  })

  it('lifts the objection only when the person confirms a new sign-up themselves', async () => {
    await leave('ann@example.org')
    await erasePersonalData(base(), { email: 'ann@example.org' })
    await signUp('ann@example.org')
    expect(await objections()).toHaveLength(1)
    await confirmLast()
    expect(await objections()).toEqual([])
    expect(await bulk('ann@example.org')).toEqual({ sent: true })
  })

  it('keeps a complaint as an objection, but not a person who never left, nor a bounce', async () => {
    await signUp('cleo@example.org')
    await confirmLast()
    await recordSuppression(test.db, { kind: 'complaint', address: 'cleo@example.org', source: 'brevo' })
    await signUp('dirk@example.org')
    await confirmLast()
    await signUp('eva@example.org')
    await confirmLast()
    await recordSuppression(test.db, { kind: 'hard', address: 'eva@example.org', source: 'smtp' })
    for (const email of ['cleo@example.org', 'dirk@example.org', 'eva@example.org']) await erasePersonalData(base(), { email })
    expect([...await objectedAmong(base(), ['cleo@example.org', 'dirk@example.org', 'eva@example.org'])]).toEqual(['cleo@example.org'])
    expect(await objections()).toHaveLength(1)
  })

  it('imports people who agreed elsewhere as confirmed, with the proof, but never anyone blocked or who left', async () => {
    await leave('ann@example.org')
    await recordSuppression(test.db, { kind: 'manual', address: 'bob@example.org', source: 'admin' })
    await signUp('cleo@example.org')
    await confirmLast()
    sent = []
    expect(await importing(['ann@example.org', 'bob@example.org', 'cleo@example.org', 'dirk@example.org', 'DIRK@example.org'])).toEqual({ imported: 1, already: 1, left: 1, blocked: 1, objected: 0 })
    const [dirk] = await test.db.select(withAddress).from(subs).where(eq(contactEmail(subs.contactId), 'dirk@example.org'))
    expect(dirk).toMatchObject({ status: 'confirmed', consentText: CONSENT, source: 'Old mailing tool' })
    // The imported person's contact is added but not confirmed: SHADE saw no proof of the address (decision 0053 point 6).
    const [contact] = await test.db.select().from(tables.contacts).where(eq(tables.contacts.id, dirk!.contactId))
    expect(contact).toMatchObject({ email: 'dirk@example.org', confirmedAt: null })
    // A blocked address gets no contact from an import.
    expect(await contactIdOf(test.db, 'bob@example.org')).toBeNull()
    // No confirmation mail for an import.
    expect(sent).toEqual([])
    // Only the plugin's own list, and only with the email capability.
    await expect(importBulkSubscribers(base(), { list: 'launch', addresses: ['x@example.org'], consentText: CONSENT, source: 'x' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(importing(Array.from({ length: 1001 }, (_, index) => `p${index}@example.org`))).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('keeps every objection valid across a rotation of APP_SECRET, once the old secret is gone', async () => {
    await leave('ann@example.org')
    await erasePersonalData(base(), { email: 'ann@example.org' })
    // The new secret with the old one as previous; rotate-secrets seals the key again.
    vault = createVault(NEW_SECRET, 'shade:plugin-settings', [OLD_SECRET])
    const result = await rotateSecrets(base(), { keys: { current: NEW_SECRET, previous: [OLD_SECRET] }, plugins: [] })
    expect(result.complete).toBe(true)
    expect(result.stores.providers.resealed).toBeGreaterThanOrEqual(1)
    // The old secret is gone: the objection still holds.
    vault = createVault(NEW_SECRET, 'shade:plugin-settings')
    expect([...await objectedAmong(base(), ['ann@example.org'])]).toEqual(['ann@example.org'])
    expect((await importing(['ann@example.org'])).objected).toBe(1)
  })

  it('fails loudly rather than mail an objected address when the key cannot be opened', async () => {
    await leave('ann@example.org')
    await erasePersonalData(base(), { email: 'ann@example.org' })
    vault = createVault(NEW_SECRET, 'shade:plugin-settings')
    await expect(importing(['ann@example.org'])).rejects.toThrow(/APP_SECRET_PREVIOUS/)
  })
})
