import * as z from 'zod'
import { BaseUpdatedAt, type ValidationIssue } from '../../../kernel/common.ts'

/*
 * The wording of core's emails (decision 0010 point 30): each email has an id and the placeholders it fills; its
 * default subject, body and sample values are texts in core's locale files (`shade/locales/<language>.json`, keys
 * `emails.<id>.subject`, `.body` and `.samples.<placeholder>`, batch ES2), so a language is one more file. An admin's
 * edited version is stored per id and language (`email_templates`); without one the default goes. Plain text only:
 * placeholders are filled with plain text, never HTML.
 */

/** A language an email is kept in: a tag such as `de`, `nl-BE` or `pt-BR`. */
export const EmailTemplateLanguageTag = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)

/** How the Messages list groups the emails. */
export const EMAIL_TEMPLATE_GROUPS = ['team', 'accounts', 'alerts', 'plugins'] as const
export type EmailTemplateGroup = (typeof EMAIL_TEMPLATE_GROUPS)[number]

/**
 * One placeholder an email fills: `{name}` in its text. A required one must stay in the body: a sign-in or reset link, and
 * what a security notice is about (who did it, the new address, the plugin). Its sample (for the preview and the test
 * email) is a text in the locale files.
 */
export interface EmailPlaceholder {
  name: string
  required?: true
}

export interface EmailText {
  subject: string
  body: string
}

export interface EmailTemplateDefinition {
  group: EmailTemplateGroup
  placeholders: readonly EmailPlaceholder[]
}

const NAME = { name: 'name' } as const
const SITE = { name: 'siteName' } as const
/** Who did it: a security notice keeps it. */
const WHO = { name: 'who', required: true } as const
const LINK = { name: 'link', required: true } as const

/**
 * Every email core sends with editable wording, by id (`<group>.<what>`); its texts are `emails.<id>.…` in core's locale
 * files. The test email is not one: it checks the settings.
 */
export const EMAIL_TEMPLATES = {
  'team.invite': { group: 'team', placeholders: [NAME, SITE, LINK] },
  'team.password-reset': { group: 'team', placeholders: [NAME, SITE, LINK] },
  'team.email-change': { group: 'team', placeholders: [NAME, SITE, LINK] },
  'team.email-change-notice': { group: 'team', placeholders: [NAME, SITE, { name: 'newEmail', required: true }] },
  'accounts.confirm': { group: 'accounts', placeholders: [NAME, SITE, LINK] },
  'accounts.account-exists': { group: 'accounts', placeholders: [NAME, SITE, LINK] },
  'accounts.password-reset': { group: 'accounts', placeholders: [NAME, SITE, LINK] },
  'accounts.organisation-invite': { group: 'accounts', placeholders: [SITE, { name: 'organisation' }, { name: 'membership' }, LINK] },
  'alerts.security': { group: 'alerts', placeholders: [SITE, { name: 'title' }, { name: 'items' }] },
  'alerts.backup-downloaded': { group: 'alerts', placeholders: [SITE, WHO, { name: 'backup' }, { name: 'takenAt' }] },
  'alerts.instance-exported': {
    group: 'alerts',
    placeholders: [SITE, WHO, { name: 'size' }, { name: 'entries' }, { name: 'media' }, { name: 'teamMembers' }, { name: 'accounts' }]
  },
  'alerts.audit-exported': { group: 'alerts', placeholders: [SITE, WHO, { name: 'format' }, { name: 'entries' }, { name: 'from' }, { name: 'to' }, { name: 'sha256' }] },
  'alerts.plugin-switched-off': { group: 'alerts', placeholders: [WHO, { name: 'plugin', required: true }, { name: 'redirects' }] }
} as const satisfies Record<string, EmailTemplateDefinition>

export type EmailTemplateId = keyof typeof EMAIL_TEMPLATES
export const EmailTemplateId = z.enum(Object.keys(EMAIL_TEMPLATES) as [EmailTemplateId, ...EmailTemplateId[]])

/** The values an email fills, one per placeholder it declares. */
export type EmailValues<Id extends EmailTemplateId> = Record<(typeof EMAIL_TEMPLATES)[Id]['placeholders'][number]['name'], string>

/** `{name}`: a placeholder in a text. Other braces are plain text. */
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g

/** The placeholders a text uses, each once, in order. */
export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map(match => match[1]!))]
}

/**
 * Fills a text's placeholders with plain text, as it is sent: nothing in a value is read as a placeholder or as HTML. A line
 * that holds only a placeholder whose value is empty goes with it (the switched-off notice without redirects).
 */
export function fillEmailText(text: string, values: Readonly<Record<string, string>>): string {
  const kept = text.split('\n').filter((line) => {
    const only = /^\{([A-Za-z][A-Za-z0-9]*)\}$/.exec(line)
    return !only || values[only[1]!] !== ''
  })
  return kept.join('\n').replace(PLACEHOLDER, (whole, name: string) => (Object.hasOwn(values, name) ? values[name]! : whole))
}

/** A subject as it is sent: one line, trimmed, at most 200 characters (as `EmailSubject` keeps it). */
export const oneLineSubject = (subject: string): string => subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 200)

/** Fills an email's subject and body. */
export function fillEmail(text: EmailText, values: Readonly<Record<string, string>>): EmailText {
  return { subject: oneLineSubject(fillEmailText(text.subject, values)), body: fillEmailText(text.body, values) }
}

/** The sample values of an email's placeholders in a language: for the preview and the test email. */
export function sampleValues(placeholders: readonly { name: string, sample: Readonly<Record<string, string>> }[], language: string): Record<string, string> {
  return Object.fromEntries(placeholders.map(placeholder => [placeholder.name, placeholder.sample[language] ?? '']))
}

/**
 * What is wrong with an edited text: a required placeholder missing from the body (a sign-in or reset link must stay), or
 * a placeholder the email does not fill. Empty when it may be saved.
 */
export function emailTextIssues(placeholders: readonly { name: string, required?: boolean }[], text: EmailText): ValidationIssue[] {
  const known = new Set(placeholders.map(placeholder => placeholder.name))
  const issues: ValidationIssue[] = []
  for (const path of ['subject', 'body'] as const) {
    for (const name of placeholdersIn(text[path])) {
      if (!known.has(name)) issues.push({ path, message: `{${name}} is not a placeholder of this email`, key: 'email.errors.placeholderUnknown', params: { placeholder: name } })
    }
  }
  const used = new Set(placeholdersIn(text.body))
  for (const placeholder of placeholders) {
    if (placeholder.required && !used.has(placeholder.name)) issues.push({ path: 'body', message: `The body must keep {${placeholder.name}}`, key: 'email.errors.placeholderMissing', params: { placeholder: placeholder.name } })
  }
  return issues
}

/** An edited subject and body, with the `updatedAt` the form loaded (null when the default was shown). */
export const UpdateEmailTemplateInput = z.strictObject({
  // One line: line breaks become spaces, as every subject (`EmailSubject`).
  subject: z.string().transform(subject => subject.replace(/[\r\n]+/g, ' ').trim()).pipe(z.string().min(1).max(200)),
  body: z.string().transform(body => body.replace(/\r\n?/g, '\n').trim()).pipe(z.string().min(1).max(10_000)),
  baseUpdatedAt: BaseUpdatedAt
})
export type UpdateEmailTemplateInput = z.input<typeof UpdateEmailTemplateInput>

/** Going back to the default, with the `updatedAt` of the edited version the form loaded. */
export const ResetEmailTemplateInput = z.strictObject({ baseUpdatedAt: BaseUpdatedAt })

/** A test of the text being edited, filled with the sample values, to the admin's own address. */
export const SendEmailTemplateTestInput = z.strictObject({
  language: EmailTemplateLanguageTag,
  subject: UpdateEmailTemplateInput.shape.subject,
  body: UpdateEmailTemplateInput.shape.body
})
export type SendEmailTemplateTestInput = z.input<typeof SendEmailTemplateTestInput>

/**
 * One email as the Messages screen shows it: per language the text that goes, whether it is edited, and the default. Its
 * languages are the site's (the default first, then the others in order) and then those its locale files add, each once.
 */
export interface EmailTemplateView {
  /** Core's id (`team.invite`) or a plugin's (`<plugin>.<key>`, decision 0010 point 32). */
  id: string
  group: EmailTemplateGroup
  /** Only for a plugin's email: whose it is and what it is called in each language of its locale files (core's are named in the admin's texts). */
  plugin?: { name: string, title: Record<string, string>, description: Record<string, string> }
  placeholders: { name: string, required: boolean, sample: Record<string, string> }[]
  /** The languages it is kept in, in the order above. */
  order: string[]
  languages: Record<string, EmailText & { edited: boolean, updatedAt: string | null, default: EmailText }>
}
