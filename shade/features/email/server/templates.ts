import { and, eq } from 'drizzle-orm'
import type * as z from 'zod'
import { pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { assertUnchangedSince, changedMeanwhile, conflict, forbidden, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { toIso } from '../../../kernel/service-helpers.ts'
import { log } from '../../../kernel/log.ts'
import { recordAudit } from '../../audit/server/index.ts'
import {
  EMAIL_TEMPLATE_LANGUAGES,
  EMAIL_TEMPLATES,
  EmailTemplateLanguage,
  emailTextIssues,
  fillEmail,
  ResetEmailTemplateInput,
  sampleValues,
  SendEmailTemplateTestInput,
  UpdateEmailTemplateInput,
  type EmailTemplateId,
  type EmailText,
  type EmailTemplateDefinition,
  type EmailTemplateView,
  type EmailValues
} from '../shared/templates.ts'
import { editorLanguages } from './editors.ts'
import { pluginEmailTemplates, placeholdersOf, type PluginEmailTemplate } from './manifest.ts'
import { sendSettingsTest } from './email.ts'
import { emailTemplates } from './email.sql.ts'

/*
 * The wording of core's emails (decision 0010 point 30): admins edit the subject and body of each email per language, with
 * the placeholders it declares (`EMAIL_TEMPLATES`); only edited versions are stored. Core's parts compose their emails with
 * `composeEmail`, which takes the edited version when there is one and the default otherwise.
 */

/** An email with its definition: core's (`EMAIL_TEMPLATES`) or a plugin's (`emailTemplates`, id `<plugin>.<key>`). */
interface Resolved {
  id: string
  definition: EmailTemplateDefinition
  plugin?: NonNullable<EmailTemplateView['plugin']>
}

const coreResolved = (id: EmailTemplateId): Resolved => ({ id, definition: EMAIL_TEMPLATES[id] })

/** A plugin's declared email, as one definition in the Messages screen's `plugins` group. */
function pluginResolved(plugin: string, key: string, template: PluginEmailTemplate): Resolved {
  return {
    id: `${plugin}.${key}`,
    definition: { group: 'plugins', placeholders: placeholdersOf(template), defaults: template.defaults },
    plugin: { name: plugin, title: template.title, description: template.description }
  }
}

/** The email of an id: core's first, else a plugin's, only while the plugin is on; undefined for none. */
function resolve(id: string): Resolved | undefined {
  if (Object.hasOwn(EMAIL_TEMPLATES, id)) return coreResolved(id as EmailTemplateId)
  for (const [plugin, templates] of pluginEmailTemplates()) {
    if (!id.startsWith(`${plugin}.`) || !isPluginOn(plugin)) continue
    const key = id.slice(plugin.length + 1)
    if (Object.hasOwn(templates, key)) return pluginResolved(plugin, key, templates[key]!)
  }
  return undefined
}

function checkedId(id: string): Resolved {
  const found = resolve(id)
  if (!found) throw notFound({ key: 'email.errors.templateNotFound' }, 'No such email')
  return found
}

function checkedLanguage(language: string): EmailTemplateLanguage {
  const parsed = EmailTemplateLanguage.safeParse(language)
  if (!parsed.success) throw notFound({ key: 'email.errors.templateNotFound' }, 'No such email')
  return parsed.data
}

/** The edited version of an email in a language, or undefined. */
async function storedText(db: DbOrTx, id: string, language: EmailTemplateLanguage) {
  const [row] = await db.select().from(emailTemplates).where(and(eq(emailTemplates.template, id), eq(emailTemplates.language, language)))
  return row
}

/**
 * An email of core's in a language (`nl…` is Dutch, anything else English, as core's emails always were), filled with
 * `values` as plain text: the edited version when an admin saved one, else the default. An edited version that no longer
 * fits the email (a placeholder a later release dropped or made required) is passed over for the default, and logged.
 * The subject is one line of at most 200 characters.
 */
export async function composeEmail<Id extends EmailTemplateId>(db: DbOrTx, id: Id, language: string, values: EmailValues<Id>): Promise<{ subject: string, text: string }> {
  return composeResolved(db, coreResolved(id), language, values)
}

async function composeResolved(db: DbOrTx, { id, definition }: Resolved, language: string, values: Readonly<Record<string, string>>): Promise<{ subject: string, text: string }> {
  const lang: EmailTemplateLanguage = language.startsWith('nl') ? 'nl' : 'en'
  const stored = await storedText(db, id, lang)
  let text: EmailText = definition.defaults[lang]
  if (stored) {
    if (emailTextIssues(definition.placeholders, stored).length) log.warn(`the edited ${id} email (${lang}) no longer fits its placeholders: the default is sent`)
    else text = { subject: stored.subject, body: stored.body }
  }
  const filled = fillEmail(text, values)
  return { subject: filled.subject, text: filled.body }
}

/**
 * A plugin's own email in a language (decision 0010 point 32; experimental): the admin's edited wording or the plugin's
 * default for `key` (declared in its manifest's `emailTemplates`), filled with `values` as plain text, as core's are: a
 * value is never read as a placeholder, and the subject is one line. Every declared placeholder needs a value (the plugin's
 * bug otherwise, thrown). Send the result with `sendEmail`. FORBIDDEN outside a plugin's context.
 */
export async function composePluginEmail(ctx: ServiceContext, key: string, language: string, values: Readonly<Record<string, string>>): Promise<{ subject: string, text: string }> {
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'email.errors.bulkPluginsOnly' }, 'Only a plugin has emails of its own')
  const template = pluginEmailTemplates().find(([name]) => name === plugin)?.[1][key]
  if (!template) throw new Error(`The plugin ${plugin} declares no email "${key}" in emailTemplates`)
  const missing = template.placeholders.filter(placeholder => !Object.hasOwn(values, placeholder.name)).map(placeholder => placeholder.name)
  if (missing.length) throw new Error(`The email ${plugin}.${key} needs a value for: ${missing.join(', ')}`)
  return composeResolved(ctx.db, pluginResolved(plugin, key, template), language, values)
}

function viewOf({ id, definition, plugin }: Resolved, rows: readonly (typeof emailTemplates.$inferSelect)[]): EmailTemplateView {
  const languages = Object.fromEntries(EMAIL_TEMPLATE_LANGUAGES.map((language) => {
    const row = rows.find(candidate => candidate.template === id && candidate.language === language)
    const fallback = definition.defaults[language]
    return [language, { subject: row?.subject ?? fallback.subject, body: row?.body ?? fallback.body, edited: !!row, updatedAt: row ? toIso(row.updatedAt) : null, default: fallback }]
  })) as EmailTemplateView['languages']
  return {
    id,
    group: definition.group,
    ...(plugin ? { plugin } : {}),
    placeholders: definition.placeholders.map(placeholder => ({ name: placeholder.name, required: !!placeholder.required, sample: placeholder.sample })),
    languages
  }
}

/** Every email with editable wording, in the catalog's order: per language the text that goes and the default. Permission `settings.update`. */
export async function listEmailTemplates(ctx: ServiceContext): Promise<EmailTemplateView[]> {
  assertCan(ctx.actor, 'settings.update')
  const rows = await ctx.db.select().from(emailTemplates)
  const plugins = pluginEmailTemplates().filter(([plugin]) => isPluginOn(plugin)).flatMap(([plugin, templates]) => Object.entries(templates).map(([key, template]) => pluginResolved(plugin, key, template)))
  return [...(Object.keys(EMAIL_TEMPLATES) as EmailTemplateId[]).map(coreResolved), ...plugins].map(resolved => viewOf(resolved, rows))
}

function refuseIssues(definition: EmailTemplateDefinition, text: EmailText): void {
  const issues = emailTextIssues(definition.placeholders, text)
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)
}

/**
 * Saves the wording of an email in a language. Permission `settings.update`. VALIDATION when the body lost a required
 * placeholder (a sign-in or reset link) or the text names one the email does not fill; NOT_FOUND for an unknown email or
 * language; CONFLICT when it changed since the form loaded it (`baseUpdatedAt`). A text equal to the default is not kept as
 * an edit. Audited (`email.templates.update`).
 */
export async function updateEmailTemplate(ctx: ServiceContext, id: string, language: string, input: z.input<typeof UpdateEmailTemplateInput>): Promise<EmailTemplateView> {
  assertCan(ctx.actor, 'settings.update')
  const resolved = checkedId(id)
  const { id: template, definition } = resolved
  const lang = checkedLanguage(language)
  const { subject, body, baseUpdatedAt } = parseInput(UpdateEmailTemplateInput, input)
  refuseIssues(definition, { subject, body })
  const asDefault = subject === definition.defaults[lang].subject && body === definition.defaults[lang].body
  await ctx.db.transaction(async (tx) => {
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
    await recordAudit(tx, ctx, { action: 'email.templates.update', targetType: 'email-template', targetId: template, summary: `Edited the wording of the ${template} email (${lang})`, meta: { change: asDefault ? 'reset' : 'edit', language: lang } })
  })
  return viewOf(resolved, await ctx.db.select().from(emailTemplates).where(eq(emailTemplates.template, template)))
}

/**
 * Puts an email in a language back to its default wording. Permission `settings.update`. CONFLICT when the edit changed
 * since the form loaded it (`baseUpdatedAt`). Audited (`email.templates.update`) when there was an edit.
 */
export async function resetEmailTemplate(ctx: ServiceContext, id: string, language: string, input: z.input<typeof ResetEmailTemplateInput>): Promise<EmailTemplateView> {
  assertCan(ctx.actor, 'settings.update')
  const resolved = checkedId(id)
  const template = resolved.id
  const lang = checkedLanguage(language)
  const { baseUpdatedAt } = parseInput(ResetEmailTemplateInput, input)
  await ctx.db.transaction(async (tx) => {
    const where = and(eq(emailTemplates.template, template), eq(emailTemplates.language, lang))
    const [current] = await tx.select({ updatedAt: emailTemplates.updatedAt }).from(emailTemplates).where(where).for('update')
    assertUnchangedSince(baseUpdatedAt, current?.updatedAt ?? null)
    if (!current) return
    await tx.delete(emailTemplates).where(where)
    await recordAudit(tx, ctx, { action: 'email.templates.update', targetType: 'email-template', targetId: template, summary: `Reset the wording of the ${template} email (${lang}) to the default`, meta: { change: 'reset', language: lang } })
  })
  return viewOf(resolved, await ctx.db.select().from(emailTemplates).where(eq(emailTemplates.template, template)))
}

/**
 * Sends the wording being edited, filled with the sample values, to the signed-in admin's own address: never to another,
 * so the screen can't mail any text to anyone. Permission `settings.update`. The same checks as a save (VALIDATION); CONFLICT
 * when the admin has no address of their own (a token's or the console's actor) or the mail server can't be reached, as for
 * the test email. Logged as a test email.
 */
export async function sendEmailTemplateTest(ctx: ServiceContext, id: string, input: z.input<typeof SendEmailTemplateTestInput>): Promise<{ to: string }> {
  assertCan(ctx.actor, 'settings.update')
  const { definition } = checkedId(id)
  const { language, subject, body } = parseInput(SendEmailTemplateTestInput, input)
  refuseIssues(definition, { subject, body })
  const to = ctx.actor ? await editorLanguages().addressOf(ctx.db, ctx.actor.id) : null
  if (!to) throw conflict({ key: 'email.errors.noOwnAddress' }, 'Only a team member signed in with their own address can send a test to themselves')
  const filled = fillEmail({ subject, body }, sampleValues(definition.placeholders, language))
  await sendSettingsTest(ctx, to, { subject: filled.subject, text: filled.body })
  return { to }
}

/**
 * Every edited wording, for the instance export's `settings.json` (decision 0003 point 11): plain text an admin wrote, no
 * personal data. No permission check: the export checked `instance.export` before it reads anything.
 */
export async function exportedEmailTemplates(db: DbOrTx): Promise<{ template: string, language: string, subject: string, body: string, updatedAt: string }[]> {
  const rows = await db.select().from(emailTemplates).orderBy(emailTemplates.template, emailTemplates.language)
  return rows.map(row => ({ template: row.template, language: row.language, subject: row.subject, body: row.body, updatedAt: toIso(row.updatedAt) }))
}
