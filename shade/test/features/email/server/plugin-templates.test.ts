// The team tells email each member's own address and language (registered at load, as in the API).
import '../../../../features/team/server/kept-data.ts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadPlugins } from '../../../../exports/plugins.ts'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { composePluginEmail, listEmailTemplates, resetEmailTemplate, updateEmailTemplate } from '../../../../features/email/server/templates.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * A plugin's editable emails (decision 0010 point 32, batch C8): declared in the manifest's `emailTemplates`, edited on the
 * Messages screen beside core's, written with `composePluginEmail`.
 */

const shop = definePlugin({
  name: 'shop',
  version: '1.0.0',
  description: 'Sends order mail',
  capabilities: { email: {} },
  emailTemplates: {
    'order-confirmation': {
      title: { en: 'Order confirmation', nl: 'Orderbevestiging' },
      description: { en: 'Sent when an order is paid.', nl: 'Verstuurd als een bestelling betaald is.' },
      placeholders: [{ name: 'name', sample: 'Ann de Vries' }, { name: 'number', required: true, sample: 'SH-1001' }, { name: 'note', sample: { en: 'Thanks!', nl: 'Bedankt!' } }],
      defaults: {
        en: { subject: 'Your order {number}', body: 'Dear {name},\n\nOrder {number} is paid.\n\n{note}' },
        nl: { subject: 'Je bestelling {number}', body: 'Beste {name},\n\nBestelling {number} is betaald.\n\n{note}' }
      }
    }
  }
})

describe('plugins\' editable emails', () => {
  let test: TestDatabase
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeEach(async () => {
    test = await createTestDatabase()
    await loadPlugins([shop, { name: 'quiet', version: '1.0.0', description: 'Sends none' }], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch(['shop', 'quiet'], ['shop', 'quiet'])
  })
  afterEach(async () => {
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch([], [])
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    vault,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const asShop = () => asPlugin(admin(), 'shop')
  const values = { name: 'Ann', number: 'SH-1001', note: 'Thanks!' }

  it('sends the default wording in the language asked, until an admin edits it', async () => {
    expect(await composePluginEmail(asShop(), 'order-confirmation', 'en', values)).toEqual({ subject: 'Your order SH-1001', text: 'Dear Ann,\n\nOrder SH-1001 is paid.\n\nThanks!' })
    expect(await composePluginEmail(asShop(), 'order-confirmation', 'nl-NL', values)).toEqual({ subject: 'Je bestelling SH-1001', text: 'Beste Ann,\n\nBestelling SH-1001 is betaald.\n\nThanks!' })
    // A language beyond the two gets English, as core's emails do.
    expect((await composePluginEmail(asShop(), 'order-confirmation', 'de', values)).subject).toBe('Your order SH-1001')
  })

  it('shows them on the Messages screen in a group of their own, named by the plugin, and only while the plugin is on', async () => {
    const view = (await listEmailTemplates(admin())).find(item => item.id === 'shop.order-confirmation')!
    expect(view).toMatchObject({
      group: 'plugins',
      plugin: { name: 'shop', title: { en: 'Order confirmation', nl: 'Orderbevestiging' } },
      placeholders: [{ name: 'name', required: false, sample: { en: 'Ann de Vries', nl: 'Ann de Vries' } }, { name: 'number', required: true }, { name: 'note', sample: { en: 'Thanks!', nl: 'Bedankt!' } }],
      languages: { en: { edited: false, subject: 'Your order {number}' }, nl: { edited: false, subject: 'Je bestelling {number}' } }
    })
    setPluginSwitch(['shop', 'quiet'], ['quiet'])
    expect((await listEmailTemplates(admin())).some(item => item.id === 'shop.order-confirmation')).toBe(false)
    await expect(updateEmailTemplate(admin(), 'shop.order-confirmation', 'en', { subject: 'x {number}', body: 'y {number}' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('sends the admin\'s edited wording, refuses an edit that loses a required placeholder or names an unknown one, and goes back to the default', async () => {
    const edited = await updateEmailTemplate(admin(), 'shop.order-confirmation', 'en', { subject: 'Thanks for order {number}', body: 'Hi {name}, order {number} is on its way.' })
    expect(edited.languages.en.edited).toBe(true)
    expect(await composePluginEmail(asShop(), 'order-confirmation', 'en', values)).toEqual({ subject: 'Thanks for order SH-1001', text: 'Hi Ann, order SH-1001 is on its way.' })
    // The other language keeps its default.
    expect((await composePluginEmail(asShop(), 'order-confirmation', 'nl', values)).subject).toBe('Je bestelling SH-1001')

    await expect(updateEmailTemplate(admin(), 'shop.order-confirmation', 'en', { subject: 'Thanks', body: 'No number here' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateEmailTemplate(admin(), 'shop.order-confirmation', 'en', { subject: 'Thanks {number}', body: '{number} {unknown}' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateEmailTemplate(Object.create(admin(), { actor: { value: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Ed' } } }) as ServiceContext, 'shop.order-confirmation', 'en', { subject: 'x {number}', body: 'y {number}' })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await resetEmailTemplate(admin(), 'shop.order-confirmation', 'en', { baseUpdatedAt: edited.languages.en.updatedAt })
    expect((await composePluginEmail(asShop(), 'order-confirmation', 'en', values)).subject).toBe('Your order SH-1001')
  })

  it('fills the placeholders as plain text: a value is never read as a placeholder or as a new header line', async () => {
    const mail = await composePluginEmail(asShop(), 'order-confirmation', 'en', { name: '{number} <b>Ann</b>', number: 'SH-1001\r\nBcc: spy@example.org', note: '' })
    expect(mail.subject).toBe('Your order SH-1001 Bcc: spy@example.org')
    expect(mail.subject).not.toMatch(/[\r\n]/)
    expect(mail.text.startsWith('Dear {number} <b>Ann</b>,')).toBe(true)
    // The empty note's line goes with it.
    expect(mail.text.endsWith('is paid.\n')).toBe(true)
  })

  it('is for the plugin that declared it, and every placeholder needs a value', async () => {
    await expect(composePluginEmail(admin(), 'order-confirmation', 'en', values)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(composePluginEmail(asPlugin(admin(), 'quiet'), 'order-confirmation', 'en', values)).rejects.toThrow(/declares no email/)
    await expect(composePluginEmail(asShop(), 'order-confirmation', 'en', { name: 'Ann' })).rejects.toThrow(/needs a value for: number, note/)
  })

  it('refuses a plugin whose declaration does not hold together', async () => {
    const attempt = (emailTemplates: unknown, capabilities: object = { email: {} }) => loadPlugins([{ ...shop, capabilities, emailTemplates } as never], { db: test.db, migrate: false, pluginsDir: '.' })
    const good = shop.emailTemplates!['order-confirmation']!
    await expect(attempt(shop.emailTemplates, {})).rejects.toThrow(/needs the email capability/)
    await expect(attempt({ 'Order Confirmation': good })).rejects.toThrow(/the key is lower case/)
    await expect(attempt({ 'order-confirmation': { ...good, defaults: { ...good.defaults, en: { subject: 'Order', body: 'Dear {name}' } } } })).rejects.toThrow(/must keep \{number\}|body must keep/)
    await expect(attempt({ 'order-confirmation': { ...good, defaults: { ...good.defaults, nl: { subject: 'Order {number}', body: 'Hoi {number} {onbekend}' } } } })).rejects.toThrow(/not a placeholder/)
    await expect(attempt({ 'order-confirmation': { ...good, title: { en: 'Order confirmation' } } })).rejects.toThrow(/title\.nl is missing/)
  })
})
