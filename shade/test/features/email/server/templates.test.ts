// The team tells email each member's own address and language (registered at load, as in the API).
import '../../../../features/team/server/kept-data.ts'
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createVault } from '../../../../kernel/vault.ts'
import type { EmailDriver } from '../../../../features/email/server/drivers/types.ts'
import { listEmailLog, updateEmailSettings } from '../../../../features/email/server/email.ts'
import { composeEmail, listEmailTemplates, resetEmailTemplate, sendEmailTemplateTest, updateEmailTemplate } from '../../../../features/email/server/templates.ts'
import { EMAIL_TEMPLATES, emailTextIssues, fillEmailText, placeholdersIn } from '../../../../features/email/shared/templates.ts'
import { log } from '../../../../kernel/log.ts'
import { configureCoreLocales, coreCatalogue } from '../../../../kernel/messages.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * The wording of core's emails (decision 0010 point 30): edited per email and language, with its placeholders, reset to the
 * default, and a test to the admin's own address.
 */

/** Core's own locale files, in the source tree. */
const CORE_LOCALES = fileURLToPath(new URL('../../../../locales', import.meta.url))

describe('the catalog', () => {
  it('declares every placeholder its defaults use, each default keeps its required ones, and every placeholder has a sample', () => {
    const files = coreCatalogue()
    expect(Object.keys(files).sort()).toEqual(['en', 'nl'])
    for (const [id, definition] of Object.entries(EMAIL_TEMPLATES)) {
      for (const [language, texts] of Object.entries(files)) {
        const text = { subject: texts[`emails.${id}.subject`]!, body: texts[`emails.${id}.body`]! }
        expect(emailTextIssues(definition.placeholders, text), `${id} (${language})`).toEqual([])
        for (const placeholder of definition.placeholders) expect(texts[`emails.${id}.samples.${placeholder.name}`], `${id}.${placeholder.name} (${language})`).toBeTypeOf('string')
      }
    }
  })

  it('keeps the substance of every link mail and security notice: its link, or who did what', () => {
    const required = Object.fromEntries(Object.entries(EMAIL_TEMPLATES).map(([id, definition]) => [id, definition.placeholders.filter(placeholder => 'required' in placeholder && placeholder.required).map(placeholder => placeholder.name)]))
    expect(required).toEqual({
      'team.invite': ['link'],
      'team.password-reset': ['link'],
      'team.email-change': ['link'],
      'team.email-change-notice': ['newEmail'],
      'accounts.confirm': ['link'],
      'accounts.account-exists': ['link'],
      'accounts.password-reset': ['link'],
      'accounts.organisation-invite': ['link'],
      'alerts.security': [],
      'alerts.backup-downloaded': ['who'],
      'alerts.instance-exported': ['who'],
      'alerts.audit-exported': ['who'],
      'alerts.plugin-switched-off': ['who', 'plugin']
    })
  })

  it('fills placeholders as plain text, once, and drops a line that only held an empty one', () => {
    expect(fillEmailText('Hi {name}, {name}! {unknown} {not a placeholder}', { name: '{name} <b>Ann</b>' })).toBe('Hi {name} <b>Ann</b>, {name} <b>Ann</b>! {unknown} {not a placeholder}')
    expect(fillEmailText('One\n\n{redirects}\n\nTwo', { redirects: '' })).toBe('One\n\n\nTwo')
    expect(placeholdersIn('{a} {b} {a} {1x}')).toEqual(['a', 'b'])
  })
})

describe('email templates', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]
  let adminId: string
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeEach(async () => {
    test = await createTestDatabase()
    sent = []
    const [admin] = await test.db.insert(tables.teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin', locale: 'nl' }).returning()
    adminId = admin!.id
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' = 'admin', id = adminId): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id, role, name: 'Anna' },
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
  const invite = { subject: 'Welkom bij {siteName}', body: 'Hoi {name},\n\nKlik: {link}' }

  it('sends the default until an edit is saved, then the edit, in the language asked for', async () => {
    const values = { name: 'Ann', siteName: 'Voorbeeld', link: 'https://admin.example.org/reset-password?token=x' }
    expect(await composeEmail(test.db, 'team.invite', 'nl', values)).toEqual({ subject: 'Je bent uitgenodigd voor het beheer van Voorbeeld', text: 'Beste Ann,\n\nJe hebt een account gekregen voor het beheer van Voorbeeld. Kies een wachtwoord om in te loggen:\n\nhttps://admin.example.org/reset-password?token=x\n\nDe link werkt zeven dagen en één keer.' })

    const view = await updateEmailTemplate(context(), 'team.invite', 'nl', { ...invite, baseUpdatedAt: null })
    expect(view.languages.nl).toMatchObject({ ...invite, edited: true })
    expect(view.languages.en!.edited).toBe(false)
    expect(await composeEmail(test.db, 'team.invite', 'nl-BE', values)).toEqual({ subject: 'Welkom bij Voorbeeld', text: 'Hoi Ann,\n\nKlik: https://admin.example.org/reset-password?token=x' })
    // English is still the default.
    expect((await composeEmail(test.db, 'team.invite', 'en', values)).subject).toBe('You are invited to the admin of Voorbeeld')
    // Only the edited one is stored.
    expect(await test.db.select().from(tables.emailTemplates)).toHaveLength(1)
  })

  it('refuses a body without its required placeholder, or with one the email does not fill', async () => {
    await expect(updateEmailTemplate(context(), 'team.password-reset', 'en', { subject: 'Reset', body: 'Go to the admin and ask again.' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'body', key: 'email.errors.placeholderMissing', params: { placeholder: 'link' } }] })
    // In the subject only, the link is still missing from the body.
    await expect(updateEmailTemplate(context(), 'accounts.password-reset', 'nl', { subject: '{link}', body: 'Hoi {name}' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'body', params: { placeholder: 'link' } }] })
    await expect(updateEmailTemplate(context(), 'team.invite', 'en', { subject: 'Hi {firstName}', body: '{link} {password}' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'subject', key: 'email.errors.placeholderUnknown', params: { placeholder: 'firstName' } }, { path: 'body', params: { placeholder: 'password' } }] })
    // A security notice keeps who or what it is about.
    await expect(updateEmailTemplate(context(), 'team.email-change-notice', 'nl', { subject: 'Let op', body: 'Je adres wordt gewijzigd.' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'body', params: { placeholder: 'newEmail' } }] })
    await expect(updateEmailTemplate(context(), 'team.nothing', 'en', invite)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(updateEmailTemplate(context(), 'team.invite', 'de', invite)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await test.db.select().from(tables.emailTemplates)).toEqual([])
  })

  it('keeps a subject on one line, and sends plain text only', async () => {
    const view = await updateEmailTemplate(context(), 'alerts.security', 'en', { subject: 'New:\r\n{title}\n', body: '<b>{title}</b>\n\n{items}' })
    expect(view.languages.en!.subject).toBe('New: {title}')
    const filled = await composeEmail(test.db, 'alerts.security', 'en', { title: 'Contact\r\nBcc: x@example.org', siteName: 'Voorbeeld', items: 'Name:\n<script>Ann</script>' })
    expect(filled).toEqual({ subject: 'New: Contact Bcc: x@example.org', text: '<b>Contact\r\nBcc: x@example.org</b>\n\nName:\n<script>Ann</script>' })
    expect(Object.keys(filled)).toEqual(['subject', 'text'])
  })

  it('resets to the default, and saving the default text stores nothing', async () => {
    const edited = await updateEmailTemplate(context(), 'team.invite', 'en', invite)
    const reset = await resetEmailTemplate(context(), 'team.invite', 'en', { baseUpdatedAt: edited.languages.en!.updatedAt })
    expect(reset.languages.en).toMatchObject({ edited: false, updatedAt: null, subject: 'You are invited to the admin of {siteName}' })
    expect(await test.db.select().from(tables.emailTemplates)).toEqual([])

    await updateEmailTemplate(context(), 'team.invite', 'en', invite)
    await updateEmailTemplate(context(), 'team.invite', 'en', reset.languages.en!.default)
    expect(await test.db.select().from(tables.emailTemplates)).toEqual([])

    const audit = (await test.db.select().from(tables.auditLog)).filter(row => row.action === 'email.templates.update')
    expect(audit.map(row => row.meta)).toEqual([{ change: 'edit', language: 'en' }, { change: 'reset', language: 'en' }, { change: 'edit', language: 'en' }, { change: 'reset', language: 'en' }])
    expect(audit[0]).toMatchObject({ targetType: 'email-template', targetId: 'team.invite' })
  })

  it('is for admins only', async () => {
    for (const run of [
      () => listEmailTemplates(context('editor')),
      () => updateEmailTemplate(context('editor'), 'team.invite', 'en', invite),
      () => resetEmailTemplate(context('editor'), 'team.invite', 'en', {}),
      () => sendEmailTemplateTest(context('editor'), 'team.invite', { language: 'en', ...invite })
    ]) await expect(run()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await listEmailTemplates(context())).toHaveLength(Object.keys(EMAIL_TEMPLATES).length)
  })

  it('refuses to save over, or reset, a change saved since the form loaded', async () => {
    const first = await updateEmailTemplate(context(), 'team.invite', 'en', { ...invite, baseUpdatedAt: null })
    // A second form that loaded the default: someone saved meanwhile.
    await expect(updateEmailTemplate(context(), 'team.invite', 'en', { ...invite, subject: 'Other', baseUpdatedAt: null })).rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    await new Promise(resolve => setTimeout(resolve, 5))
    const second = await updateEmailTemplate(context(), 'team.invite', 'en', { ...invite, subject: 'Second', baseUpdatedAt: first.languages.en!.updatedAt })
    await expect(updateEmailTemplate(context(), 'team.invite', 'en', { ...invite, baseUpdatedAt: first.languages.en!.updatedAt })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(resetEmailTemplate(context(), 'team.invite', 'en', { baseUpdatedAt: first.languages.en!.updatedAt })).rejects.toMatchObject({ code: 'CONFLICT' })
    const [row] = await test.db.select().from(tables.emailTemplates)
    expect(row?.subject).toBe('Second')
    expect(second.languages.en!.updatedAt).not.toBe(first.languages.en!.updatedAt)
  })

  it('sends a test of the text being edited, with sample values, to the admin\'s own address only', async () => {
    await updateEmailSettings(context(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
    expect(await sendEmailTemplateTest(context(), 'team.invite', { language: 'nl', ...invite })).toEqual({ to: 'anna@example.org' })
    expect(sent).toMatchObject([{ to: ['anna@example.org'], subject: 'Welkom bij Voorbeeld', text: 'Hoi Ann de Vries,\n\nKlik: https://admin.example.org/reset-password?token=voorbeeld' }])
    expect((await listEmailLog(context(), {})).items).toMatchObject([{ source: 'test', subject: 'Welkom bij Voorbeeld' }])
    // Nothing was saved by testing it.
    expect(await test.db.select().from(tables.emailTemplates)).toEqual([])
    await expect(sendEmailTemplateTest(context(), 'team.invite', { language: 'nl', subject: 'x', body: 'no link' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // An actor without an address of their own (the console, a token's system actor) has nowhere to send it.
    await test.db.update(tables.teamMembers).set({ active: false }).where(eq(tables.teamMembers.id, adminId))
    await expect(sendEmailTemplateTest(context(), 'team.invite', { language: 'nl', ...invite })).rejects.toMatchObject({ code: 'CONFLICT', key: 'email.errors.noOwnAddress' })
  })

  it('keeps an email in the site\'s languages and its files\', the default first, and refuses another', async () => {
    const [view] = await listEmailTemplates(context())
    expect(view!.order).toEqual(['nl', 'en'])
    expect(Object.keys(view!.languages)).toEqual(['nl', 'en'])
    expect(view!.placeholders[0]).toEqual({ name: 'name', required: false, sample: { nl: 'Ann de Vries', en: 'Ann de Vries' } })
    await expect(sendEmailTemplateTest(context(), 'team.invite', { language: 'de', ...invite })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(resetEmailTemplate(context(), 'team.invite', 'de', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  describe('a third language (batch ES2)', () => {
    let dir: string
    beforeEach(async () => {
      await test.db.insert(tables.settings).values({
        id: 1,
        values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }, { code: 'de', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
      })
      dir = mkdtempSync(join(tmpdir(), 'shade-locales-'))
      for (const file of ['en.json', 'nl.json']) copyFileSync(join(CORE_LOCALES, file), join(dir, file))
    })
    afterEach(() => {
      configureCoreLocales(CORE_LOCALES)
      rmSync(dir, { recursive: true, force: true })
    })
    const values = { name: 'Ann', siteName: 'Voorbeeld', link: 'https://admin.example.org/reset-password?token=x' }

    it('sends a site language without a file the site default\'s text, and offers it for editing', async () => {
      configureCoreLocales(dir)
      expect((await composeEmail(test.db, 'team.invite', 'de-DE', values)).subject).toBe('Je bent uitgenodigd voor het beheer van Voorbeeld')
      const view = (await listEmailTemplates(context())).find(item => item.id === 'team.invite')!
      expect(view.order).toEqual(['nl', 'en', 'de'])
      expect(view.languages.de).toMatchObject({ edited: false, subject: 'Je bent uitgenodigd voor het beheer van {siteName}' })
      await updateEmailTemplate(context(), 'team.invite', 'de', { subject: 'Willkommen bei {siteName}', body: 'Hallo {name}: {link}' })
      expect((await composeEmail(test.db, 'team.invite', 'de', values)).subject).toBe('Willkommen bei Voorbeeld')
    })

    it('sends a de file\'s text once there is one, and its samples', async () => {
      writeFileSync(join(dir, 'de.json'), JSON.stringify({ emails: { 'team.invite': { subject: 'Einladung zur Verwaltung von {siteName}', body: 'Hallo {name},\n\n{link}', samples: { name: 'Anna Schmidt' } } } }))
      configureCoreLocales(dir)
      expect(await composeEmail(test.db, 'team.invite', 'de-AT', values)).toEqual({ subject: 'Einladung zur Verwaltung von Voorbeeld', text: 'Hallo Ann,\n\nhttps://admin.example.org/reset-password?token=x' })
      const view = (await listEmailTemplates(context())).find(item => item.id === 'team.invite')!
      expect(view.placeholders[0]?.sample).toEqual({ nl: 'Ann de Vries', en: 'Ann de Vries', de: 'Anna Schmidt' })
      // A language neither the site nor a file has gets the site's default.
      expect((await composeEmail(test.db, 'team.invite', 'fr', values)).subject).toBe('Je bent uitgenodigd voor het beheer van Voorbeeld')
    })
  })

  it('passes over an edit that no longer fits its placeholders for the default', async () => {
    await test.db.insert(tables.emailTemplates).values({ template: 'team.invite', language: 'en', subject: 'Hi', body: 'No link here' })
    const filled = await composeEmail(test.db, 'team.invite', 'en', { name: 'Ann', siteName: 'Voorbeeld', link: 'https://x.example.org' })
    expect(filled.text).toContain('https://x.example.org')
  })
})
