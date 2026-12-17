// The team tells email each member's own address and language (registered at load, as in the API).
import '../../../../../modules/team/team/server/kept-data.ts'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadModules } from '../../../../../exports/installed-all.ts'
import { asModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { composeModuleEmail, listEmailTemplates, resetEmailTemplate, updateEmailTemplate } from '../../../../../modules/email/email/server/templates.ts'
import { moduleCatalogue, setModuleMessages } from '../../../../../kernel/messages.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * A module's editable emails (decision 0013 point 25, batch C8): declared in the manifest's `emailTemplates`, edited on the
 * Messages screen beside core's, written with `composeModuleEmail`. Its texts are in the module's locale files (batch ES2).
 */

const shop = defineModule({
  name: 'shop',
  version: '1.0.0',
  description: 'Sends order mail',
  capabilities: { email: {} },
  emailTemplates: {
    'order-confirmation': { placeholders: [{ name: 'name' }, { name: 'number', required: true }, { name: 'note' }] }
  }
})

/** The shop's locale files, by language. */
const files = {
  en: { emails: { 'order-confirmation': { title: 'Order confirmation', description: 'Sent when an order is paid.', subject: 'Your order {number}', body: 'Dear {name},\n\nOrder {number} is paid.\n\n{note}', samples: { name: 'Ann de Vries', number: 'SH-1001', note: 'Thanks!' } } } },
  nl: { emails: { 'order-confirmation': { title: 'Orderbevestiging', description: 'Verstuurd als een bestelling betaald is.', subject: 'Je bestelling {number}', body: 'Beste {name},\n\nBestelling {number} is betaald.\n\n{note}', samples: { note: 'Bedankt!' } } } }
}

/** A folder of module folders with the shop's, its locale files as given. */
const folders: string[] = []
function modulesWith(locales: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'shade-plugin-emails-'))
  folders.push(dir)
  mkdirSync(join(dir, 'shop', 'locales'), { recursive: true })
  for (const [language, texts] of Object.entries(locales)) writeFileSync(join(dir, 'shop', 'locales', `${language}.json`), JSON.stringify(texts))
  return dir
}
afterAll(() => {
  for (const dir of folders) rmSync(dir, { recursive: true, force: true })
})

describe('modules\' editable emails', () => {
  let test: TestDatabase
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeEach(async () => {
    test = await createTestDatabase()
    await loadModules([shop, { name: 'quiet', version: '1.0.0', description: 'Sends none' }], { db: test.db, migrate: false, modulesDir: modulesWith(files) })
    setInstalledModuleSwitch(['shop', 'quiet'], ['shop', 'quiet'])
  })
  afterEach(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch([], [])
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db, { vault })
  const asShop = () => asModule(admin(), 'shop')
  const values = { name: 'Ann', number: 'SH-1001', note: 'Thanks!' }

  it('sends the default wording in the language asked, until an admin edits it', async () => {
    expect(await composeModuleEmail(asShop(), 'order-confirmation', 'en', values)).toEqual({ subject: 'Your order SH-1001', text: 'Dear Ann,\n\nOrder SH-1001 is paid.\n\nThanks!' })
    expect(await composeModuleEmail(asShop(), 'order-confirmation', 'nl-NL', values)).toEqual({ subject: 'Je bestelling SH-1001', text: 'Beste Ann,\n\nBestelling SH-1001 is betaald.\n\nThanks!' })
    // A language neither the site nor a file has gets the site's default (Dutch here).
    expect((await composeModuleEmail(asShop(), 'order-confirmation', 'de', values)).subject).toBe('Je bestelling SH-1001')
  })

  it('reads its texts from the module\'s locale files: a de file is one more language', async () => {
    const loaded = moduleCatalogue('shop')
    expect(loaded.nl?.['emails.order-confirmation.subject']).toBe('Je bestelling {number}')
    setModuleMessages('shop', { ...loaded, de: { 'emails.order-confirmation.subject': 'Ihre Bestellung {number}', 'emails.order-confirmation.title': 'Bestellbestätigung' } })
    expect(await composeModuleEmail(asShop(), 'order-confirmation', 'de-CH', values)).toEqual({ subject: 'Ihre Bestellung SH-1001', text: 'Beste Ann,\n\nBestelling SH-1001 is betaald.\n\nThanks!' })
    const view = (await listEmailTemplates(admin())).find(item => item.id === 'shop.order-confirmation')!
    expect(view.order).toEqual(['nl', 'en', 'de'])
    expect(view.plugin?.title).toEqual({ de: 'Bestellbestätigung', en: 'Order confirmation', nl: 'Orderbevestiging' })
    await expect(updateEmailTemplate(admin(), 'shop.order-confirmation', 'fr', { subject: 'x {number}', body: 'y {number}' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('shows them on the Messages screen in a group of their own, named by the module, and only while the module is on', async () => {
    const view = (await listEmailTemplates(admin())).find(item => item.id === 'shop.order-confirmation')!
    expect(view).toMatchObject({
      group: 'modules',
      plugin: { name: 'shop', title: { en: 'Order confirmation', nl: 'Orderbevestiging' } },
      // A sample the Dutch file leaves out is English's.
      placeholders: [{ name: 'name', required: false, sample: { en: 'Ann de Vries', nl: 'Ann de Vries' } }, { name: 'number', required: true }, { name: 'note', sample: { en: 'Thanks!', nl: 'Bedankt!' } }],
      order: ['nl', 'en'],
      languages: { en: { edited: false, subject: 'Your order {number}' }, nl: { edited: false, subject: 'Je bestelling {number}' } }
    })
    setInstalledModuleSwitch(['shop', 'quiet'], ['quiet'])
    expect((await listEmailTemplates(admin())).some(item => item.id === 'shop.order-confirmation')).toBe(false)
    await expect(updateEmailTemplate(admin(), 'shop.order-confirmation', 'en', { subject: 'x {number}', body: 'y {number}' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('sends the admin\'s edited wording, refuses an edit that loses a required placeholder or names an unknown one, and goes back to the default', async () => {
    const edited = await updateEmailTemplate(admin(), 'shop.order-confirmation', 'en', { subject: 'Thanks for order {number}', body: 'Hi {name}, order {number} is on its way.' })
    expect(edited.languages.en!.edited).toBe(true)
    expect(await composeModuleEmail(asShop(), 'order-confirmation', 'en', values)).toEqual({ subject: 'Thanks for order SH-1001', text: 'Hi Ann, order SH-1001 is on its way.' })
    // The other language keeps its default.
    expect((await composeModuleEmail(asShop(), 'order-confirmation', 'nl', values)).subject).toBe('Je bestelling SH-1001')

    await expect(updateEmailTemplate(admin(), 'shop.order-confirmation', 'en', { subject: 'Thanks', body: 'No number here' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateEmailTemplate(admin(), 'shop.order-confirmation', 'en', { subject: 'Thanks {number}', body: '{number} {unknown}' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateEmailTemplate(Object.create(admin(), { actor: { value: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Ed' } } }) as ServiceContext, 'shop.order-confirmation', 'en', { subject: 'x {number}', body: 'y {number}' })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await resetEmailTemplate(admin(), 'shop.order-confirmation', 'en', { baseUpdatedAt: edited.languages.en!.updatedAt })
    expect((await composeModuleEmail(asShop(), 'order-confirmation', 'en', values)).subject).toBe('Your order SH-1001')
  })

  it('fills the placeholders as plain text: a value is never read as a placeholder or as a new header line', async () => {
    const mail = await composeModuleEmail(asShop(), 'order-confirmation', 'en', { name: '{number} <b>Ann</b>', number: 'SH-1001\r\nBcc: spy@example.org', note: '' })
    expect(mail.subject).toBe('Your order SH-1001 Bcc: spy@example.org')
    expect(mail.subject).not.toMatch(/[\r\n]/)
    expect(mail.text.startsWith('Dear {number} <b>Ann</b>,')).toBe(true)
    // The empty note's line goes with it.
    expect(mail.text.endsWith('is paid.\n')).toBe(true)
  })

  it('is for the module that declared it, and every placeholder needs a value', async () => {
    await expect(composeModuleEmail(admin(), 'order-confirmation', 'en', values)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(composeModuleEmail(asModule(admin(), 'quiet'), 'order-confirmation', 'en', values)).rejects.toThrow(/declares no email/)
    await expect(composeModuleEmail(asShop(), 'order-confirmation', 'en', { name: 'Ann' })).rejects.toThrow(/needs a value for: number, note/)
  })

  it('refuses a module whose declaration or locale files do not hold together', async () => {
    const attempt = (emailTemplates: unknown, capabilities: object = { email: {} }, locales: Record<string, unknown> = files) => loadModules([{ ...shop, capabilities, emailTemplates } as never], { db: test.db, migrate: false, modulesDir: modulesWith(locales) })
    const good = shop.emailTemplates!['order-confirmation']!
    const english = files.en.emails['order-confirmation']
    const withEnglish = (changes: Record<string, unknown>) => ({ ...files, en: { emails: { 'order-confirmation': { ...english, ...changes } } } })
    await expect(attempt(shop.emailTemplates, {})).rejects.toThrow(/needs the email capability/)
    await expect(attempt({ 'Order Confirmation': good })).rejects.toThrow(/the key is lower case/)
    await expect(attempt({ 'order-confirmation': { ...good, title: { en: 'Order confirmation' } } })).rejects.toThrow(/title is not part of it: its texts are emails\.order-confirmation/)
    await expect(attempt({ 'order-confirmation': {} })).rejects.toThrow(/must be \{ placeholders/)
    await expect(attempt(shop.emailTemplates, { email: {} }, withEnglish({ body: 'Dear {name}' }))).rejects.toThrow(/locales\/en\.json: emails\.order-confirmation\.body: The body must keep \{number\}/)
    await expect(attempt(shop.emailTemplates, { email: {} }, { ...files, nl: { emails: { 'order-confirmation': { subject: 'Order {number}', body: 'Hoi {number} {onbekend}' } } } })).rejects.toThrow(/locales\/nl\.json: .*not a placeholder/)
    await expect(attempt(shop.emailTemplates, { email: {} }, withEnglish({ title: undefined }))).rejects.toThrow(/locales\/en\.json needs the text emails\.order-confirmation\.title/)
    await expect(attempt(shop.emailTemplates, { email: {} }, withEnglish({ samples: { name: 'Ann' } }))).rejects.toThrow(/needs the text emails\.order-confirmation\.samples\.number/)
    await expect(attempt(shop.emailTemplates, { email: {} }, { nl: files.nl })).rejects.toThrow(/locales\/en\.json needs the text/)
  })
})
