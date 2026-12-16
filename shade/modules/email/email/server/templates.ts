import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import { moduleOfContext, type ServiceContext, withDb, inTransaction } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { assertUnchangedSince, changedMeanwhile, conflict, forbidden, INVALID_INPUT, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { log } from '../../../../kernel/log.ts'
import { fittingLanguage } from '../../../../kernel/languages.ts'
import { coreCatalogue, messagesFrom, moduleCatalogue, textsIn, type MessageCatalogue } from '../../../../kernel/messages.ts'
import { readLanguages } from '../../../settings/settings/server/index.ts'
import {
  EMAIL_TEMPLATES,
  emailTextIssues,
  fillEmail,
  ResetEmailTemplateInput,
  sampleValues,
  SendEmailTemplateTestInput,
  UpdateEmailTemplateInput,
  type EmailPlaceholder,
  type EmailTemplateGroup,
  type EmailTemplateId,
  type EmailText,
  type EmailTemplateView,
  type EmailValues
} from '../shared/templates.ts'
import { editorLanguages } from './editors.ts'
import { moduleEmailTemplates, type ModuleEmailTemplate } from './manifest.ts'
import { sendSettingsTest } from './email.ts'
import { emailTemplates } from './email.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The wording of core's emails (decision 0013 point 23): admins edit the subject and body of each email per language, with
 * the placeholders it declares (`EMAIL_TEMPLATES`); only edited versions are stored. The defaults are texts in locale
 * files (batch ES2): core's in `shade/locales`, a module's in its own `locales`, so a language is one more file. An email
 * is kept in the site's languages and those its files add. Core's parts compose their emails with `composeEmail`, which
 * takes the edited version when there is one and the default otherwise.
 */

/** Whose locale files core's own emails are in, as an error names them. */
const CORE = 'SHADE'

/** An email with what it needs: its placeholders and where its texts are (`<prefix>.subject` in `catalogue`). */
interface Resolved {
  id: string
  group: EmailTemplateGroup
  placeholders: readonly EmailPlaceholder[]
  catalogue: MessageCatalogue
  owner: string
  prefix: string
  plugin?: NonNullable<EmailTemplateView['plugin']>
}

const coreResolved = (id: EmailTemplateId): Resolved => ({ id, group: EMAIL_TEMPLATES[id].group, placeholders: EMAIL_TEMPLATES[id].placeholders, catalogue: coreCatalogue(), owner: CORE, prefix: `emails.${id}` })

/** A module's declared email, as one definition in the Messages screen's `modules` group, named in each language of its files. */
function moduleResolved(plugin: string, key: string, template: ModuleEmailTemplate): Resolved {
  const catalogue = moduleCatalogue(plugin)
  const prefix = `emails.${key}`
  const named = (field: 'title' | 'description') => textsIn(catalogue, `${prefix}.${field}`, Object.keys(catalogue), 'en', plugin)
  return {
    id: `${plugin}.${key}`,
    group: 'modules',
    placeholders: template.placeholders,
    catalogue,
    owner: plugin,
    prefix,
    plugin: { name: plugin, title: named('title'), description: named('description') }
  }
}

/** The email of an id: core's first, else a module's, only while the module is on; undefined for none. */
function resolve(id: string): Resolved | undefined {
  if (Object.hasOwn(EMAIL_TEMPLATES, id)) return coreResolved(id as EmailTemplateId)
  for (const [plugin, templates] of moduleEmailTemplates()) {
    if (!id.startsWith(`${plugin}.`) || !isInstalledModuleOn(plugin)) continue
    const key = id.slice(plugin.length + 1)
    if (Object.hasOwn(templates, key)) return moduleResolved(plugin, key, templates[key]!)
  }
  return undefined
}

function checkedId(id: string): Resolved {
  const found = resolve(id)
  if (!found) throw notFound({ key: 'email.errors.templateNotFound' }, 'No such email')
  return found
}

/** The site's languages, the default first, and its default. */
interface SiteLanguages {
  list: string[]
  default: string
}

async function siteLanguages(db: DbOrTx): Promise<SiteLanguages> {
  const languages = await readLanguages({ db })
  return { list: [languages.default, ...languages.others.map(other => other.code)], default: languages.default }
}

/** The languages an email is kept in: the site's (the default first), then those its locale files add, each once. */
const languagesOf = (resolved: Resolved, site: SiteLanguages): string[] => [...new Set([...site.list, ...Object.keys(resolved.catalogue)])]

/** NOT_FOUND for a language the email is not kept in. */
function checkedLanguage(language: string, languages: readonly string[]): string {
  if (!languages.includes(language)) throw notFound({ key: 'email.errors.templateNotFound' }, 'No such email')
  return language
}

/** The default wording in a language: its locale file's, else the site default's, else English (`messagesFrom`). */
function defaultText({ catalogue, owner, prefix }: Resolved, language: string, site: SiteLanguages): EmailText {
  const messages = messagesFrom(catalogue, language, site.default, owner)
  return { subject: messages.t(`${prefix}.subject`), body: messages.t(`${prefix}.body`) }
}

/** The placeholders with their sample in each language, found as the defaults are. */
function placeholdersWithSamples({ placeholders, catalogue, owner, prefix }: Resolved, languages: readonly string[], site: SiteLanguages): EmailTemplateView['placeholders'] {
  return placeholders.map(placeholder => ({
    name: placeholder.name,
    required: !!placeholder.required,
    sample: textsIn(catalogue, `${prefix}.samples.${placeholder.name}`, languages, site.default, owner)
  }))
}

/** The edited version of an email in a language, or undefined. */
async function storedText(db: DbOrTx, id: string, language: string) {
  const [row] = await db.select().from(emailTemplates).where(and(eq(emailTemplates.template, id), eq(emailTemplates.language, language)))
  return row
}

/**
 * An email of core's in a language (a tag or an `Accept-Language` header: the one of the email's languages that fits
 * it, else the site's default), filled with `values` as plain text: the edited version when an admin saved one, else
 * the default. An edited version that no longer fits the email (a placeholder a later release dropped or made required)
 * is passed over for the default, and logged. The subject is one line of at most 200 characters.
 */
export async function composeEmail<Id extends EmailTemplateId>(ctx: DataContext, id: Id, language: string, values: EmailValues<Id>): Promise<{ subject: string, text: string }> {
  return composeResolved(db(ctx), coreResolved(id), language, values)
}

async function composeResolved(db: DbOrTx, resolved: Resolved, language: string, values: Readonly<Record<string, string>>): Promise<{ subject: string, text: string }> {
  const site = await siteLanguages(db)
  const lang = fittingLanguage(language, languagesOf(resolved, site)) ?? site.default
  const stored = await storedText(db, resolved.id, lang)
  let text = defaultText(resolved, lang, site)
  if (stored) {
    if (emailTextIssues(resolved.placeholders, stored).length) log.warn(`the edited ${resolved.id} email (${lang}) no longer fits its placeholders: the default is sent`)
    else text = { subject: stored.subject, body: stored.body }
  }
  const filled = fillEmail(text, values)
  return { subject: filled.subject, text: filled.body }
}

/**
 * A module's own email in a language (decision 0013 point 25; experimental): the admin's edited wording or the module's
 * default for `key` (declared in its manifest's `emailTemplates`, its texts in its locale files), filled with `values` as
 * plain text, as core's are: a value is never read as a placeholder, and the subject is one line. Every declared
 * placeholder needs a value (the module's bug otherwise, thrown). Send the result with `sendEmail`. FORBIDDEN outside a
 * module's context.
 */
export async function composeModuleEmail(ctx: ServiceContext, key: string, language: string, values: Readonly<Record<string, string>>): Promise<{ subject: string, text: string }> {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'email.errors.bulkModulesOnly' }, 'Only a plugin has emails of its own')
  const template = moduleEmailTemplates().find(([name]) => name === plugin)?.[1][key]
  if (!template) throw new Error(`The plugin ${plugin} declares no email "${key}" in emailTemplates`)
  const missing = template.placeholders.filter(placeholder => !Object.hasOwn(values, placeholder.name)).map(placeholder => placeholder.name)
  if (missing.length) throw new Error(`The email ${plugin}.${key} needs a value for: ${missing.join(', ')}`)
  return composeResolved(db(ctx), moduleResolved(plugin, key, template), language, values)
}

function viewOf(resolved: Resolved, rows: readonly (typeof emailTemplates.$inferSelect)[], site: SiteLanguages): EmailTemplateView {
  const order = languagesOf(resolved, site)
  const languages = Object.fromEntries(order.map((language) => {
    const row = rows.find(candidate => candidate.template === resolved.id && candidate.language === language)
    const fallback = defaultText(resolved, language, site)
    return [language, { subject: row?.subject ?? fallback.subject, body: row?.body ?? fallback.body, edited: !!row, updatedAt: row ? toIso(row.updatedAt) : null, default: fallback }]
  }))
  return {
    id: resolved.id,
    group: resolved.group,
    ...(resolved.plugin ? { plugin: resolved.plugin } : {}),
    placeholders: placeholdersWithSamples(resolved, order, site),
    order,
    languages
  }
}

/** Every email with editable wording, in the catalog's order: per language the text that goes and the default. Permission `settings.update`. */
export async function listEmailTemplates(ctx: ServiceContext): Promise<EmailTemplateView[]> {
  assertCan(ctx.actor, 'settings.update')
  const [rows, site] = await Promise.all([db(ctx).select().from(emailTemplates), siteLanguages(db(ctx))])
  const plugins = moduleEmailTemplates().filter(([plugin]) => isInstalledModuleOn(plugin)).flatMap(([plugin, templates]) => Object.entries(templates).map(([key, template]) => moduleResolved(plugin, key, template)))
  return [...(Object.keys(EMAIL_TEMPLATES) as EmailTemplateId[]).map(coreResolved), ...plugins].map(resolved => viewOf(resolved, rows, site))
}

function refuseIssues(resolved: Resolved, text: EmailText): void {
  const issues = emailTextIssues(resolved.placeholders, text)
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)
}

/**
 * Saves the wording of an email in a language. Permission `settings.update`. VALIDATION when the body lost a required
 * placeholder (a sign-in or reset link) or the text names one the email does not fill; NOT_FOUND for an unknown email or
 * a language it is not kept in; CONFLICT when it changed since the form loaded it (`baseUpdatedAt`). A text equal to the
 * default is not kept as an edit. Audited (`email.templates.update`).
 */
export async function updateEmailTemplate(ctx: ServiceContext, id: string, language: string, input: z.input<typeof UpdateEmailTemplateInput>): Promise<EmailTemplateView> {
  assertCan(ctx.actor, 'settings.update')
  const resolved = checkedId(id)
  const template = resolved.id
  const site = await siteLanguages(db(ctx))
  const lang = checkedLanguage(language, languagesOf(resolved, site))
  const { subject, body, baseUpdatedAt } = parseInput(UpdateEmailTemplateInput, input)
  refuseIssues(resolved, { subject, body })
  const fallback = defaultText(resolved, lang, site)
  const asDefault = subject === fallback.subject && body === fallback.body
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const where = and(eq(emailTemplates.template, template), eq(emailTemplates.language, lang))
    const [current] = await tx.select({ updatedAt: emailTemplates.updatedAt }).from(emailTemplates).where(where).for('update')
    assertUnchangedSince(baseUpdatedAt, current?.updatedAt ?? null)
    if (asDefault) {
      // The default needs no row: nothing to keep, and nothing changed when there was none.
      if (!current) return
      await tx.delete(emailTemplates).where(where)
    } else if (!current && baseUpdatedAt !== undefined) {
      // Nothing was stored when the form loaded: a first edit saved meanwhile is someone else's.
      const [made] = await tx.insert(emailTemplates).values({ template, language: lang, subject, body, updatedAt: new Date() }).onConflictDoNothing().returning({ template: emailTemplates.template })
      if (!made) throw changedMeanwhile()
    } else {
      await tx.insert(emailTemplates).values({ template, language: lang, subject, body, updatedAt: new Date() })
        .onConflictDoUpdate({ target: [emailTemplates.template, emailTemplates.language], set: { subject, body, updatedAt: new Date() } })
    }
    await recordAudit(withDb(ctx, tx), ctx, { action: 'email.templates.update', targetType: 'email-template', targetId: template, summary: `Edited the wording of the ${template} email (${lang})`, meta: { change: asDefault ? 'reset' : 'edit', language: lang } })
  })
  return viewOf(resolved, await db(ctx).select().from(emailTemplates).where(eq(emailTemplates.template, template)), site)
}

/**
 * Puts an email in a language back to its default wording. Permission `settings.update`. CONFLICT when the edit changed
 * since the form loaded it (`baseUpdatedAt`). Audited (`email.templates.update`) when there was an edit.
 */
export async function resetEmailTemplate(ctx: ServiceContext, id: string, language: string, input: z.input<typeof ResetEmailTemplateInput>): Promise<EmailTemplateView> {
  assertCan(ctx.actor, 'settings.update')
  const resolved = checkedId(id)
  const template = resolved.id
  const site = await siteLanguages(db(ctx))
  const lang = checkedLanguage(language, languagesOf(resolved, site))
  const { baseUpdatedAt } = parseInput(ResetEmailTemplateInput, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const where = and(eq(emailTemplates.template, template), eq(emailTemplates.language, lang))
    const [current] = await tx.select({ updatedAt: emailTemplates.updatedAt }).from(emailTemplates).where(where).for('update')
    assertUnchangedSince(baseUpdatedAt, current?.updatedAt ?? null)
    if (!current) return
    await tx.delete(emailTemplates).where(where)
    await recordAudit(withDb(ctx, tx), ctx, { action: 'email.templates.update', targetType: 'email-template', targetId: template, summary: `Reset the wording of the ${template} email (${lang}) to the default`, meta: { change: 'reset', language: lang } })
  })
  return viewOf(resolved, await db(ctx).select().from(emailTemplates).where(eq(emailTemplates.template, template)), site)
}

/**
 * Sends the wording being edited, filled with the sample values, to the signed-in admin's own address: never to another,
 * so the screen can't mail any text to anyone. Permission `settings.update`. The same checks as a save (VALIDATION); CONFLICT
 * when the admin has no address of their own (a token's or the console's actor) or the mail server can't be reached, as for
 * the test email; NOT_FOUND for a language the email is not kept in. Logged as a test email.
 */
export async function sendEmailTemplateTest(ctx: ServiceContext, id: string, input: z.input<typeof SendEmailTemplateTestInput>): Promise<{ to: string }> {
  assertCan(ctx.actor, 'settings.update')
  const resolved = checkedId(id)
  const { language, subject, body } = parseInput(SendEmailTemplateTestInput, input)
  const site = await siteLanguages(db(ctx))
  const languages = languagesOf(resolved, site)
  checkedLanguage(language, languages)
  refuseIssues(resolved, { subject, body })
  const to = ctx.actor ? await editorLanguages().addressOf(db(ctx), ctx.actor.id) : null
  if (!to) throw conflict({ key: 'email.errors.noOwnAddress' }, 'Only a team member signed in with their own address can send a test to themselves')
  const filled = fillEmail({ subject, body }, sampleValues(placeholdersWithSamples(resolved, languages, site), language))
  await sendSettingsTest(ctx, to, { subject: filled.subject, text: filled.body })
  return { to }
}

/**
 * Every edited wording, for the instance export's `settings.json` (decision 0007 point 11): plain text an admin wrote, no
 * personal data. No permission check: the export checked `instance.export` before it reads anything.
 */
export async function exportedEmailTemplates(ctx: DataContext): Promise<{ template: string, language: string, subject: string, body: string, updatedAt: string }[]> {
  const rows = await db(ctx).select().from(emailTemplates).orderBy(emailTemplates.template, emailTemplates.language)
  return rows.map(row => ({ template: row.template, language: row.language, subject: row.subject, body: row.body, updatedAt: toIso(row.updatedAt) }))
}
