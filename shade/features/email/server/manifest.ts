import { join } from 'node:path'
import * as z from 'zod'
import { readLocales, type MessageCatalogue } from '../../../kernel/messages.ts'
import { registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { registerPluginValues } from '../../../kernel/plugins/manifest-parts.ts'
import { EMAIL_TEMPLATES, emailTextIssues } from '../shared/templates.ts'

/*
 * The email capability (decision 0011 point 11, decision 0013 point 4), registered by email, its provider: send email
 * through the instance's email provider. Untrusted plugins send only to the instance's admins (the bridge's
 * `email.admins`), never to other addresses. A plugin with it is switched on only once email is set up, and email
 * cannot be switched off while a plugin that is on needs it (provider settings, `CAPABILITY_SERVICE`). No manifest
 * part of its own: nothing in a manifest derives it, so a plugin declares it.
 */
registerCapability<Record<string, never>>({
  name: 'email',
  settings: 'email',
  sandboxName: 'email:send',
  untrusted: true,
  params: z.strictObject({}),
  lines: () => [],
  canBeOptional: true,
  available: () => true
})

/**
 * An email of a plugin an admin may edit (decision 0013 point 25): the placeholders it fills. Its texts are in the plugin's
 * locale files (`locales/<language>.json`, batch ES2): `emails.<key>.title` and `.description` (what admins call it on the
 * Messages screen, and when it is sent), `.subject` and `.body` (the wording that goes until an admin edits it, plain
 * text) and `.samples.<name>` (what fills the preview and the test email), each in `en.json` at least.
 */
export interface PluginEmailTemplate {
  /** `{name}` in the texts; `required` ones must stay in an edited body. */
  placeholders: readonly { name: string, required?: true }[]
}

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The plugin's emails whose wording an admin may edit, by key (`order-confirmation`; lower case, digits and hyphens): their
     * id on the Messages screen is `<plugin>.<key>`, their texts `emails.<key>.…` in its locale files. The plugin writes one
     * with `composePluginEmail`. Experimental (decision 0012 point 6). Needs the `email` capability.
     */
    emailTemplates?: Record<string, PluginEmailTemplate>
  }
}

const KEY = /^[a-z][a-z0-9-]{0,63}$/
const PLACEHOLDER_NAME = /^[A-Za-z][A-Za-z0-9]*$/

/** The placeholders a manifest declares, as far as they are `{ name, required? }` (`validate` refuses the rest). */
function declaredPlaceholders(template: unknown): { name: string, required?: true }[] {
  const placeholders: unknown = typeof template === 'object' && template !== null && 'placeholders' in template ? template.placeholders : undefined
  if (!Array.isArray(placeholders)) return []
  return (placeholders as unknown[]).flatMap(placeholder => (typeof placeholder === 'object' && placeholder !== null && 'name' in placeholder && typeof placeholder.name === 'string'
    ? [{ name: placeholder.name, ...'required' in placeholder && placeholder.required === true ? { required: true as const } : {} }]
    : []))
}

/** The texts each email needs in the plugin's `locales/en.json`, by the key's last part. */
const NEEDED = ['title', 'description', 'subject', 'body'] as const

/** What is wrong with a plugin's email texts in its folder's `locales`: missing from `en.json`, or a text that does not fit its placeholders. */
function localeProblems(templates: Record<string, PluginEmailTemplate>, dir: string, problems: string[]): void {
  let catalogue: MessageCatalogue
  try {
    catalogue = readLocales(join(dir, 'locales'))
  } catch (error) {
    problems.push((error as Error).message)
    return
  }
  const english = catalogue.en ?? {}
  for (const [key, template] of Object.entries(templates)) {
    const at = `emails.${key}`
    const placeholders = declaredPlaceholders(template)
    for (const field of NEEDED) {
      if (!english[`${at}.${field}`]?.trim()) problems.push(`locales/en.json needs the text ${at}.${field}`)
    }
    for (const placeholder of placeholders) {
      if (english[`${at}.samples.${placeholder.name}`] === undefined) problems.push(`locales/en.json needs the text ${at}.samples.${placeholder.name}`)
    }
    for (const [language, texts] of Object.entries(catalogue)) {
      const subject = texts[`${at}.subject`]
      const body = texts[`${at}.body`]
      if (subject === undefined && body === undefined) continue
      const text = { subject: subject ?? english[`${at}.subject`] ?? '', body: body ?? english[`${at}.body`] ?? '' }
      for (const issue of emailTextIssues(placeholders, text)) problems.push(`locales/${language}.json: ${at}.${issue.path}: ${issue.message}`)
    }
  }
}

const templates = registerPluginValues<Record<string, PluginEmailTemplate>>({
  key: 'emailTemplates',
  validate: (plugin, problems) => {
    if (plugin.emailTemplates === undefined) return
    if (typeof plugin.emailTemplates !== 'object' || plugin.emailTemplates === null) {
      problems.push('emailTemplates must be an object of emails by key')
      return
    }
    if (!plugin.capabilities?.email) problems.push('emailTemplates needs the email capability')
    for (const [key, template] of Object.entries(plugin.emailTemplates)) {
      const at = `emailTemplates.${key}`
      if (!KEY.test(key)) problems.push(`${at}: the key is lower case letters, digits and hyphens, starting with a letter`)
      if (typeof template !== 'object' || template === null || !Array.isArray(template.placeholders)) {
        problems.push(`${at} must be { placeholders: [{ name, required? }] }`)
        continue
      }
      const extra = Object.keys(template).filter(field => field !== 'placeholders')
      if (extra.length) problems.push(`${at}: ${extra.join(', ')} ${extra.length === 1 ? 'is' : 'are'} not part of it: its texts are emails.${key}.… in the plugin's locales/<language>.json`)
      const names = (template.placeholders as readonly unknown[]).map(placeholder => (typeof placeholder === 'object' && placeholder !== null && 'name' in placeholder ? placeholder.name : undefined))
      if (names.some(name => typeof name !== 'string' || !PLACEHOLDER_NAME.test(name))) problems.push(`${at}: placeholder names are letters and digits, starting with a letter`)
      if (new Set(names).size !== names.length) problems.push(`${at}: a placeholder is declared twice`)
      // Core's own ids are `<group>.<what>`: a plugin never takes one.
      if (`${plugin.name}.${key}` in EMAIL_TEMPLATES) problems.push(`${at}: ${plugin.name}.${key} is one of SHADE's own emails`)
    }
  },
  validateFolder: (plugin, dir, problems) => {
    if (plugin.emailTemplates && typeof plugin.emailTemplates === 'object') localeProblems(plugin.emailTemplates, dir, problems)
  },
  of: plugin => plugin.emailTemplates
})

/** The emails plugins declared, by plugin. */
export function pluginEmailTemplates(): [string, Record<string, PluginEmailTemplate>][] {
  return templates.entries()
}
