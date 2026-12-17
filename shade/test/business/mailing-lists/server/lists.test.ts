import { eq, getTableColumns } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// The capability check the API runs (a module without `email` is refused), as the module manager registers it.
import '../../../../modules/packages/packages/server/capabilities.ts'
import { loadModules } from '../../../../exports/installed-all.ts'
import { asModule, type ServiceContext } from '../../../../kernel/context.ts'
import { setInstalledModuleSwitch } from '../../../../kernel/modules/switch.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { contactEmail, contactIdOf } from '../../../../modules/contacts/contacts/server/index.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createVault, type Vault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../modules/audit/audit/server/audit.ts'
import { updateEmailSettings } from '../../../../modules/email/email/server/email.ts'
import { BULK_PER_DAY, confirmBulkSubscription, requestBulkSubscription, sendBulkEmail, unsubscribeBulk } from '../../../../modules/business/mailing-lists/server/subscriptions.ts'
import { listBulkLists, listBulkSubscribers } from '../../../../modules/business/mailing-lists/server/lists.ts'
import { recordSuppression } from '../../../../modules/email/email/server/suppressions.ts'
import { erasePersonalData } from '../../../../features/privacy/server/privacy.ts'
import { testContext } from '../../../testing/context.ts'

const subs = tables.mailingListSubscriptions
/** A subscription with its contact's address, as the tests read it. */
const withAddress = { ...getTableColumns(subs), address: contactEmail(subs.contactId) }

/*
 * The Lists screen's reads (decision 0013 point 24.8): every module's lists with who stands how, the sends of the last
 * 24 hours against the cap, and one list's subscribers; admins only (`private.read`).
 */

const URLS = { confirmUrl: 'https://example.org/api/v1/account/newsletter/confirm', unsubscribeUrl: 'https://example.org/api/v1/account/newsletter/unsubscribe' }
const CONSENT = 'I want the launch announcements. I can unsubscribe at any time.'
const OLD_SECRET = 'a-test-secret-that-is-long-enough-to-use'

describe('the Lists screen', () => {
  let test: TestDatabase
  let sent: { to: string[], text: string }[]
  let vault: Vault

  beforeEach(async () => {
    test = await createTestDatabase()
    sent = []
    vault = createVault(OLD_SECRET, 'shade:plugin-settings')
    await loadModules([
      { name: 'news', version: '1.0.0', description: 'Has a list', capabilities: { email: {} } },
      { name: 'other', version: '1.0.0', description: 'Has a list too', capabilities: { email: {} } }
    ], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch(['news', 'other'], ['news', 'other'])
    await updateEmailSettings(base(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' }, smtpPassword: 'geheim123' })
  })
  afterEach(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch([], [])
    await test.drop()
  })

  const base = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => testContext(test.db, {
    actor,
    vault,
    mail: { send: async (message) => {
      sent.push(message)
    } }
  })
  const news = () => asModule(base(), 'news')
  const signUp = (address: string, ctx = news()) => requestBulkSubscription(ctx, {
    list: 'launch', address, consentText: CONSENT, confirmUrl: URLS.confirmUrl, subject: 'Please confirm', text: 'Confirm here: {confirmUrl}\n'
  })
  const confirmLast = (ctx = news()) => confirmBulkSubscription(ctx, { token: new URL(/https:\S+/.exec(sent.at(-1)!.text)![0]).searchParams.get('token')! })
  const bulk = (to: string, ctx = news()) => sendBulkEmail(ctx, { list: 'launch', to, subject: 'Launch day', text: 'We are live.', unsubscribeUrl: URLS.unsubscribeUrl })
  async function leave(address: string) {
    await signUp(address)
    await confirmLast()
    const [row] = await test.owner.select(withAddress).from(subs).where(eq(contactEmail(subs.contactId), address))
    await unsubscribeBulk(news(), { token: row!.unsubscribeToken })
  }

  it('counts each list\'s subscribers by status, a standing block as suppressed, and each plugin\'s sends against its cap', async () => {
    for (const address of ['ann@example.org', 'bob@example.org', 'cleo@example.org']) {
      await signUp(address)
      await confirmLast()
    }
    await leave('dirk@example.org')
    await signUp('eva@example.org')
    await recordSuppression(test.owner, { kind: 'manual', address: 'bob@example.org', source: 'admin' })
    await recordSuppression(test.owner, { kind: 'hard', address: 'cleo@example.org', source: 'smtp' })
    await signUp('ann@example.org', asModule(base(), 'other'))
    expect(await bulk('ann@example.org')).toEqual({ sent: true })
    await erasePersonalData(base(), { email: 'dirk@example.org' })
    await leave('fien@example.org')

    expect(await listBulkLists(base())).toEqual({
      lists: [
        { plugin: 'news', list: 'launch', subscribed: 1, pending: 1, unsubscribed: 1, suppressed: 2 },
        { plugin: 'other', list: 'launch', subscribed: 0, pending: 1, unsubscribed: 0, suppressed: 0 }
      ],
      plugins: [{ plugin: 'news', sent: 1, cap: BULK_PER_DAY }, { plugin: 'other', sent: 0, cap: BULK_PER_DAY }],
      objections: 1
    })

    const suppressed = await listBulkSubscribers(base(), 'news', 'launch', { status: 'suppressed' })
    expect(suppressed.items.map(item => [item.address, item.status, item.endedBy])).toEqual(expect.arrayContaining([['bob@example.org', 'suppressed', null], ['cleo@example.org', 'suppressed', 'bounce']]))
    expect(suppressed.total).toBe(2)
    const all = await listBulkSubscribers(base(), 'news', 'launch', {})
    expect(all.total).toBe(5)
    expect(all.items.find(item => item.address === 'fien@example.org')).toMatchObject({ status: 'unsubscribed', endedBy: 'link' })
    // Each subscriber leads to their contact on the People screen.
    expect(all.items.find(item => item.address === 'fien@example.org')!.contactId).toBe(await contactIdOf(test, 'fien@example.org'))
  })

  it('counts a block only while it stands, whatever lists a contact is on', async () => {
    const addresses = ['ann@example.org', 'bob@example.org', 'cleo@example.org', 'dina@example.org', 'eli@example.org']
    for (const address of addresses) {
      await signUp(address)
      await confirmLast()
      await signUp(address, asModule(base(), 'other'))
      await confirmLast(asModule(base(), 'other'))
    }
    const now = new Date('2026-12-02T12:00:00Z')
    await test.owner.insert(tables.emailSuppressions).values([
      { address: 'bob@example.org', reason: 'soft', source: 'smtp', softCount: 3, until: new Date('2026-12-05T12:00:00Z') },
      { address: 'cleo@example.org', reason: 'soft', source: 'smtp', softCount: 3, until: new Date('2026-12-01T12:00:00Z') },
      { address: 'dina@example.org', reason: 'complaint', source: 'smtp' },
      { address: 'eli@example.org', reason: 'soft', source: 'smtp', softCount: 1, until: null }
    ])
    const lists = async (at: Date) => (await listBulkLists(base(), at)).lists
    // Bob's soft bounce stands and Dina's complaint does; Cleo's soft bounce has run out and Eli's never held.
    const standing = { subscribed: 3, pending: 0, unsubscribed: 0, suppressed: 2 }
    expect(await lists(now)).toEqual([
      { plugin: 'news', list: 'launch', ...standing },
      { plugin: 'other', list: 'launch', ...standing }
    ])
    // Once Bob's soft bounce has run out too, only the complaint holds anyone back, on both lists.
    const later = { subscribed: 4, pending: 0, unsubscribed: 0, suppressed: 1 }
    expect(await lists(new Date('2026-12-06T12:00:00Z'))).toEqual([
      { plugin: 'news', list: 'launch', ...later },
      { plugin: 'other', list: 'launch', ...later }
    ])
  })

  it('is for admins only, and answers NOT_FOUND for a list nobody is on', async () => {
    const editor = base({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Editor' })
    await expect(listBulkLists(editor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listBulkSubscribers(editor, 'news', 'launch', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listBulkSubscribers(base(), 'news', 'launch', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(listBulkSubscribers(base(), 'News!', 'launch', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
