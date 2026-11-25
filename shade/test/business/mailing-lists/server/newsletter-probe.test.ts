import { getTableColumns } from 'drizzle-orm'
// Accounts tells email which language an editor chose (registered at load, as in the API).
import '../../../../features/team/server/kept-data.ts'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// The capability check the API runs (a plugin without `email` is refused), as the plugin manager registers it.
import '../../../../features/plugin-manager/server/capabilities.ts'
import { loadDevPlugins, loadPlugins } from '../../../../exports/plugins-all.ts'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import type { PluginRequest, PluginRoute } from '../../../../kernel/plugins/define.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { contactEmail } from '../../../../business/contacts/server/index.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import type { EmailDriver } from '../../../../features/email/server/drivers/types.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
import { recordSuppression } from '../../../../features/email/server/suppressions.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const subs = tables.mailingListSubscriptions
/** A subscription with its contact's address, as the tests read it. */
const withAddress = { ...getTableColumns(subs), address: contactEmail(subs.contactId) }

/*
 * The `newsletter-probe` fixture (decision 0010 point 31, batch C4): the newsletter plugin's planned flow, written against
 * the public plugin SDK only, run end to end through its own routes: double opt-in, one-click unsubscribe, suppression
 * per list. The routes' handlers are called as the dispatcher calls them; the mail goes to a recording driver.
 */

const fixtures = fileURLToPath(new URL('../../../testing/fixtures/plugins', import.meta.url))

describe('newsletter-probe: a plugin\'s mailing list through the public SDK', () => {
  let test: TestDatabase
  let routes: PluginRoute[]
  let sent: Parameters<EmailDriver['send']>[0][]
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevPlugins([`${fixtures}/newsletter-probe`])
    await loadPlugins([probe!.plugin], { db: test.db, migrate: true, pluginsDir: fixtures })
    setPluginSwitch(['newsletter-probe'], ['newsletter-probe'])
    routes = probe!.plugin.server?.routes ?? []
    await updateEmailSettings(admin(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' }, smtpPassword: 'geheim123' })
  })
  afterAll(async () => {
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch([], [])
    await test.drop()
  })

  function admin(): ServiceContext {
    return {
      db: test.db, log, trace, vault, via: 'admin',
      actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
      accountUrl: 'https://example.org',
      get files(): never {
        throw new Error('unused')
      },
      rebuild: { request: () => {}, flush: async () => {} },
      mail: { send: async message => void sent.push(message) }
    }
  }
  /** Calls one of the probe's routes as the dispatcher does: as the plugin. */
  async function call(method: string, path: string, request: Partial<PluginRequest> = {}) {
    const route = routes.find(entry => entry.method === method && entry.path === path)!
    return route.handler(asPlugin(admin(), 'newsletter-probe'), { params: {}, query: {}, body: undefined, headers: {}, ip: '203.0.113.9', ...request }) as Promise<unknown>
  }
  const tokenIn = (link: string) => new URL(link).searchParams.get('token')!
  const rowOf = async (address: string) => (await test.db.select(withAddress).from(subs)).find(row => row.address === address)!

  it('runs the whole flow: sign-up, double opt-in, a mail, one-click unsubscribe, and nothing after', async () => {
    sent = []
    // The visitor is told the same whatever the address.
    expect(await call('POST', '/subscribe', { body: { address: 'Ann@Example.org' } })).toEqual({ ok: true })
    expect(await call('POST', '/subscribe', { body: { address: 'ann@example.org' } })).toEqual({ ok: true })
    expect(sent).toHaveLength(1)
    const confirmLink = /https:\S+/.exec(sent[0]!.text)![0]
    expect(confirmLink.startsWith('https://example.org/api/v1/account/newsletter-probe/confirm?token=')).toBe(true)
    expect(await rowOf('ann@example.org')).toMatchObject({ status: 'pending', consentText: expect.stringContaining('launch announcements') })

    // The team sends before the confirmation: nothing goes.
    const mail = { to: 'ann@example.org', subject: 'We are live', text: 'Launch day.' }
    expect(await call('POST', '/send', { body: mail })).toEqual({ sent: false, reason: 'not-subscribed' })

    expect(await call('POST', '/confirm', { query: { token: tokenIn(confirmLink) } })).toEqual({ confirmed: { list: 'launch', address: 'ann@example.org', contactId: expect.any(String) } })
    expect((await rowOf('ann@example.org')).confirmedAt).toBeInstanceOf(Date)

    sent = []
    expect(await call('POST', '/send', { body: mail })).toEqual({ sent: true })
    const unsubscribe = /<(https:[^>]+)>/.exec(sent[0]!.headers!['List-Unsubscribe']!)![1]!
    expect(unsubscribe.startsWith('https://example.org/api/v1/account/newsletter-probe/unsubscribe?token=')).toBe(true)
    expect(sent[0]!.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(sent[0]!.text).toContain(unsubscribe)

    // The mail program posts the one click; the person never sees a page.
    expect(await call('POST', '/unsubscribe', { query: { token: tokenIn(unsubscribe) }, rawBody: 'List-Unsubscribe=One-Click' })).toEqual({ unsubscribed: { list: 'launch', address: 'ann@example.org', contactId: expect.any(String) } })
    expect(await rowOf('ann@example.org')).toMatchObject({ status: 'unsubscribed', endedBy: 'one-click' })
    sent = []
    expect(await call('POST', '/send', { body: mail })).toEqual({ sent: false, reason: 'not-subscribed' })
    expect(sent).toEqual([])
  })

  it('keeps suppression per list: leaving one list, or bouncing, never touches the wrong one', async () => {
    sent = []
    for (const list of ['launch', 'offers']) {
      await call('POST', '/subscribe', { body: { address: 'bob@example.org', list } })
      await call('POST', '/confirm', { query: { token: tokenIn(/https:\S+/.exec(sent.at(-1)!.text)![0]) } })
    }
    const offers = (await test.db.select(withAddress).from(subs)).find(row => row.address === 'bob@example.org' && row.list === 'offers')!
    await call('POST', '/unsubscribe', { query: { token: offers.unsubscribeToken } })
    sent = []
    expect(await call('POST', '/send', { body: { to: 'bob@example.org', list: 'offers', subject: 'x', text: 'y' } })).toEqual({ sent: false, reason: 'not-subscribed' })
    expect(await call('POST', '/send', { body: { to: 'bob@example.org', list: 'launch', subject: 'x', text: 'y' } })).toEqual({ sent: true })

    // A hard bounce ends the address everywhere, and a sign-up while the block stands sends nothing.
    await recordSuppression(test.db, { kind: 'hard', address: 'bob@example.org', source: 'smtp' })
    sent = []
    expect(await call('POST', '/send', { body: { to: 'bob@example.org', list: 'launch', subject: 'x', text: 'y' } })).toEqual({ sent: false, reason: 'not-subscribed' })
    expect(await call('POST', '/subscribe', { body: { address: 'bob@example.org', list: 'launch' } })).toEqual({ ok: true })
    expect(sent).toEqual([])
  })

  it('answers a wrong confirm or unsubscribe link with not found, and a form body without the token the same', async () => {
    await expect(call('POST', '/confirm', { query: { token: 'z'.repeat(43) } })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(call('POST', '/unsubscribe', { query: { token: 'z'.repeat(43) } })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(call('POST', '/unsubscribe', { query: {} })).rejects.toMatchObject({ code: 'VALIDATION' })
  })
})
