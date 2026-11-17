import * as z from 'zod'
import { registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { registerPluginValues } from '../../../kernel/plugins/manifest-parts.ts'
import { EMAIL_TEMPLATE_LANGUAGES, EMAIL_TEMPLATES, emailTextIssues, type EmailPlaceholder, type EmailTemplateLanguage, type EmailText } from '../shared/templates.ts'

/*
 * The email capability (decision 0008 point 1, decision 0010 point 7), registered by email, its provider: send email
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

/** An email of a plugin an admin may edit (decision 0010 point 32): its wording in English and Dutch and the placeholders it fills. */
export interface PluginEmailTemplate {
  /** What admins call it on the Messages screen, per language. */
  title: Record<EmailTemplateLanguage, string>
  /** When it is sent, per language. */
  description: Record<EmailTemplateLanguage, string>
  /** `{name}` in the texts; `required` ones must stay in an edited body. `sample` fills the preview and the test mail (one text for both languages, or one each). */
  placeholders: readonly { name: string, required?: true, sample: string | Record<EmailTemplateLanguage, string> }[]
  /** The wording that goes until an admin edits it, plain text. */
  defaults: Record<EmailTemplateLanguage, EmailText>
}

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The plugin's emails whose wording an admin may edit, by key (`order-confirmation`; lower case, digits and hyphens): their
     * id on the Messages screen is `<plugin>.<key>`. The plugin writes one with `composePluginEmail`. Experimental (decision 0009
     * point 6). Needs the `email` capability.
     */
    emailTemplates?: Record<string, PluginEmailTemplate>
  }
}

/** A sample is one text for both languages, or a text for each. */
const hasSample = (sample: unknown): boolean => typeof sample === 'string' || (typeof sample === 'object' && sample !== null && EMAIL_TEMPLATE_LANGUAGES.every(language => typeof (sample as Record<string, unknown>)[language] === 'string'))

const KEY = /^[a-z][a-z0-9-]{0,63}$/
const PLACEHOLDER_NAME = /^[A-Za-z][A-Za-z0-9]*$/

/** A template as the Messages screen and `composePluginEmail` use it: the placeholders with a sample in both languages. */
export function placeholdersOf(template: PluginEmailTemplate): EmailPlaceholder[] {
  return template.placeholders.map(placeholder => ({
    name: placeholder.name,
    ...(placeholder.required ? { required: true as const } : {}),
    sample: typeof placeholder.sample === 'string' ? { en: placeholder.sample, nl: placeholder.sample } : placeholder.sample
  }))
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
      const names = (template.placeholders ?? []).map(placeholder => placeholder?.name)
      if (names.some(name => typeof name !== 'string' || !PLACEHOLDER_NAME.test(name))) problems.push(`${at}: placeholder names are letters and digits, starting with a letter`)
      if (new Set(names).size !== names.length) problems.push(`${at}: a placeholder is declared twice`)
      for (const language of EMAIL_TEMPLATE_LANGUAGES) {
        for (const field of ['title', 'description'] as const) {
          if (typeof template[field]?.[language] !== 'string' || !template[field][language].trim()) problems.push(`${at}.${field}.${language} is missing`)
        }
        const text = template.defaults?.[language]
        if (typeof text?.subject !== 'string' || !text.subject.trim() || typeof text.body !== 'string' || !text.body.trim()) {
          problems.push(`${at}.defaults.${language} needs a subject and a body`)
          continue
        }
        for (const issue of emailTextIssues(placeholdersOf(template), text)) problems.push(`${at}.defaults.${language}.${issue.path}: ${issue.message}`)
      }
      for (const placeholder of template.placeholders ?? []) {
        if (!hasSample(placeholder?.sample)) problems.push(`${at}: the placeholder ${placeholder?.name} needs a sample`)
      }
      // Core's own ids are `<group>.<what>`: a plugin never takes one.
      if (`${plugin.name}.${key}` in EMAIL_TEMPLATES) problems.push(`${at}: ${plugin.name}.${key} is one of SHADE's own emails`)
    }
  },
  of: plugin => plugin.emailTemplates
})

/** The emails plugins declared, by plugin. */
export function pluginEmailTemplates(): [string, Record<string, PluginEmailTemplate>][] {
  return templates.entries()
}
