import * as z from 'zod'
import { BaseUpdatedAt, type ValidationIssue } from '../../../kernel/common.ts'

/*
 * The wording of core's own emails (decision 0010 point 30): each email has an id, a default subject and body per
 * language (the texts core sent before they could be edited, unchanged) and the placeholders it fills. An admin's
 * edited version is stored per id and language (`email_templates`); without one the default goes. Plain text only:
 * placeholders are filled with plain text, never HTML.
 */

/** The languages core's emails are written in (decision 0018). */
export const EMAIL_TEMPLATE_LANGUAGES = ['en', 'nl'] as const
export const EmailTemplateLanguage = z.enum(EMAIL_TEMPLATE_LANGUAGES)
export type EmailTemplateLanguage = z.infer<typeof EmailTemplateLanguage>

/** How the Messages list groups the emails. */
export const EMAIL_TEMPLATE_GROUPS = ['team', 'users', 'forms', 'alerts', 'plugins'] as const
export type EmailTemplateGroup = (typeof EMAIL_TEMPLATE_GROUPS)[number]

/**
 * One placeholder an email fills: `{name}` in its text. A required one must stay in the body: a sign-in or reset link, and
 * what a security notice is about (who did it, the new address, the plugin).
 */
export interface EmailPlaceholder {
  name: string
  required?: true
  /** What the preview and the test email fill it with. */
  sample: Record<EmailTemplateLanguage, string>
}

export interface EmailText {
  subject: string
  body: string
}

export interface EmailTemplateDefinition {
  group: EmailTemplateGroup
  placeholders: readonly EmailPlaceholder[]
  defaults: Record<EmailTemplateLanguage, EmailText>
}

const same = (sample: string): Record<EmailTemplateLanguage, string> => ({ en: sample, nl: sample })
const lines = (...parts: string[]) => parts.join('\n')

const NAME: EmailPlaceholder = { name: 'name', sample: same('Ann de Vries') }
const SITE: EmailPlaceholder = { name: 'siteName', sample: same('Voorbeeld') }
/** Who did it: a security notice keeps it. */
const WHO: EmailPlaceholder = { name: 'who', required: true, sample: same('Ann de Vries') }
const link = (path: string): EmailPlaceholder => ({ name: 'link', required: true, sample: same(`https://admin.example.org/${path}`) })
const userLink = (fragment: string): EmailPlaceholder => ({ name: 'link', required: true, sample: same(`https://www.example.org/account#${fragment}=voorbeeld`) })

/** Every email core sends with editable wording, by id (`<group>.<what>`). The test email is not one: it checks the settings. */
export const EMAIL_TEMPLATES = {
  'team.invite': {
    group: 'team',
    placeholders: [NAME, SITE, link('reset-password?token=voorbeeld')],
    defaults: {
      en: { subject: 'You are invited to the admin of {siteName}', body: lines('Dear {name},', '', 'You have an account for the admin of {siteName}. Choose a password to sign in:', '', '{link}', '', 'The link works once, for seven days.') },
      nl: { subject: 'Je bent uitgenodigd voor het beheer van {siteName}', body: lines('Beste {name},', '', 'Je hebt een account gekregen voor het beheer van {siteName}. Kies een wachtwoord om in te loggen:', '', '{link}', '', 'De link werkt zeven dagen en één keer.') }
    }
  },
  'team.password-reset': {
    group: 'team',
    placeholders: [NAME, SITE, link('reset-password?token=voorbeeld')],
    defaults: {
      en: { subject: 'A new password for the admin of {siteName}', body: lines('Dear {name},', '', 'Choose a new password for the admin of {siteName}:', '', '{link}', '', 'The link works once, for an hour. Did not ask for this? Then you can ignore this email; your password stays the same.') },
      nl: { subject: 'Nieuw wachtwoord voor het beheer van {siteName}', body: lines('Beste {name},', '', 'Kies een nieuw wachtwoord voor het beheer van {siteName}:', '', '{link}', '', 'De link werkt een uur en één keer. Heb je dit niet gevraagd? Dan kun je deze e-mail negeren; je wachtwoord blijft hetzelfde.') }
    }
  },
  'team.email-change': {
    group: 'team',
    placeholders: [NAME, SITE, link('confirm-email?token=voorbeeld')],
    defaults: {
      en: { subject: 'Confirm your new email address for the admin of {siteName}', body: lines('Dear {name},', '', 'Confirm that you sign in to the admin of {siteName} with this address from now on:', '', '{link}', '', 'The link works once, for a day. Did not ask for this? Then you can ignore this email.') },
      nl: { subject: 'Bevestig je nieuwe e-mailadres voor het beheer van {siteName}', body: lines('Beste {name},', '', 'Bevestig dat je voortaan met dit adres inlogt op het beheer van {siteName}:', '', '{link}', '', 'De link werkt een dag en één keer. Heb je dit niet gevraagd? Dan kun je deze e-mail negeren.') }
    }
  },
  'team.email-change-notice': {
    group: 'team',
    placeholders: [NAME, SITE, { name: 'newEmail', required: true, sample: same('ann@example.org') }],
    defaults: {
      en: { subject: 'Your email address for the admin of {siteName} is being changed', body: lines('Dear {name},', '', 'Someone asked to change your email address for the admin of {siteName} to {newEmail}. It only changes once that address confirms it.', '', 'Was it not you? Then change your password and tell an admin.') },
      nl: { subject: 'Je e-mailadres voor het beheer van {siteName} wordt gewijzigd', body: lines('Beste {name},', '', 'Er is gevraagd om je e-mailadres voor het beheer van {siteName} te wijzigen in {newEmail}. Het verandert pas als dat adres het bevestigt.', '', 'Heb je dit niet gedaan? Wijzig dan je wachtwoord en laat het een beheerder weten.') }
    }
  },
  'users.confirm': {
    group: 'users',
    placeholders: [NAME, SITE, userLink('confirm')],
    defaults: {
      en: { subject: 'Confirm your email address for {siteName}', body: lines('Dear {name},', '', 'Confirm your email address to use your account at {siteName}. Open the link and enter the password you chose when you created it:', '', '{link}', '', 'Did not create an account? Then you can ignore this email: without this link and the password, nobody uses an account with your address.') },
      nl: { subject: 'Bevestig je e-mailadres voor {siteName}', body: lines('Beste {name},', '', 'Bevestig je e-mailadres om je account bij {siteName} te gebruiken. Open de link en vul het wachtwoord in dat je bij het aanmaken koos:', '', '{link}', '', 'Heb je geen account aangemaakt? Dan kun je deze e-mail negeren: zonder deze link en het wachtwoord gebruikt niemand een account met jouw adres.') }
    }
  },
  'users.account-exists': {
    group: 'users',
    placeholders: [NAME, SITE, userLink('reset')],
    defaults: {
      en: { subject: 'Your account at {siteName}', body: lines('Dear {name},', '', 'Someone, probably you, tried to create an account at {siteName} with this email address, but there is one already. Choose a password with this link to use it:', '', '{link}', '', 'The link works for an hour. Was it not you? Then you can ignore this email.') },
      nl: { subject: 'Je account bij {siteName}', body: lines('Beste {name},', '', 'Iemand, waarschijnlijk jij, wilde een account bij {siteName} maken met dit e-mailadres, maar er is er al een. Kies met deze link een wachtwoord om het te gebruiken:', '', '{link}', '', 'De link werkt een uur. Was jij het niet? Dan kun je deze e-mail negeren.') }
    }
  },
  'users.password-reset': {
    group: 'users',
    placeholders: [NAME, SITE, userLink('reset')],
    defaults: {
      en: { subject: 'A new password for {siteName}', body: lines('Dear {name},', '', 'Choose a new password for your account at {siteName}:', '', '{link}', '', 'The link works for an hour. Did not ask for this? Then you can ignore this email.') },
      nl: { subject: 'Nieuw wachtwoord voor {siteName}', body: lines('Beste {name},', '', 'Kies een nieuw wachtwoord voor je account bij {siteName}:', '', '{link}', '', 'De link werkt een uur. Heb je dit niet gevraagd? Dan kun je deze e-mail negeren.') }
    }
  },
  'forms.submission': {
    group: 'forms',
    placeholders: [
      { name: 'form', sample: { en: 'Contact', nl: 'Contact' } },
      SITE,
      { name: 'answers', sample: { en: lines('Name:', 'Ann de Vries', '', 'Message:', 'Could you call me back?'), nl: lines('Naam:', 'Ann de Vries', '', 'Bericht:', 'Kunt u mij terugbellen?') } }
    ],
    defaults: {
      en: { subject: '{form} via {siteName}', body: lines('A new submission of "{form}":', '', '{answers}', '', '—', 'It is also under Form submissions in your SHADE admin.') },
      nl: { subject: '{form} via {siteName}', body: lines('Een nieuwe inzending van "{form}":', '', '{answers}', '', '—', 'Je vindt hem ook onder Formulierinzendingen in je SHADE-beheer.') }
    }
  },
  'alerts.security': {
    group: 'alerts',
    placeholders: [
      SITE,
      { name: 'title', sample: { en: 'A new API token', nl: 'Een nieuw API-token' } },
      { name: 'items', sample: { en: '- Created the token "Build" (by Ann de Vries)', nl: '- Created the token "Build" (by Ann de Vries)' } }
    ],
    defaults: {
      en: { subject: '{siteName}: {title}', body: lines('{title}', '', '{items}', '', 'You get at most one email per kind of alert per hour. Every alert is listed under Errors in your SHADE admin; switch alerts on or off under Settings.') },
      nl: { subject: '{siteName}: {title}', body: lines('{title}', '', '{items}', '', 'Je krijgt hooguit één e-mail per soort melding per uur. Alle meldingen staan onder Fouten in je SHADE-beheer; zet ze aan of uit onder Instellingen.') }
    }
  },
  'alerts.backup-downloaded': {
    group: 'alerts',
    placeholders: [SITE, WHO, { name: 'backup', sample: same('2026-11-14T03-00-00') }, { name: 'takenAt', sample: same('2026-11-14T03:00:00.000Z') }],
    defaults: {
      en: { subject: '{siteName}: a backup was downloaded', body: lines('{who} downloaded backup {backup} (taken {takenAt}) from the admin.', '', 'The file is encrypted: it opens only with the backup key, which is not in the admin. If nobody expected this download, look at the audit log and change that admin\'s password.') },
      nl: { subject: '{siteName}: er is een back-up gedownload', body: lines('{who} heeft back-up {backup} (gemaakt {takenAt}) gedownload uit de admin.', '', 'Het bestand is versleuteld: het opent alleen met de back-upsleutel, die niet in de admin staat. Verwachtte niemand deze download, kijk dan in de auditlog en wijzig het wachtwoord van die beheerder.') }
    }
  },
  'alerts.instance-exported': {
    group: 'alerts',
    placeholders: [
      SITE,
      WHO,
      { name: 'size', sample: same('12.5 MB') },
      { name: 'entries', sample: same('120') },
      { name: 'media', sample: same('40') },
      { name: 'submissions', sample: same('15') },
      { name: 'teamMembers', sample: same('3') },
      { name: 'users', sample: same('8') }
    ],
    defaults: {
      en: { subject: '{siteName}: the instance was exported', body: lines('{who} exported this instance from the admin: {size}, with {entries} entries, {media} media items, {submissions} form submissions, {teamMembers} team members and {users} users.', '', 'The file is not encrypted and holds personal data. If nobody expected this export, look at the audit log and change that admin\'s password.') },
      nl: { subject: '{siteName}: de omgeving is geëxporteerd', body: lines('{who} heeft deze omgeving geëxporteerd uit de admin: {size}, met {entries} items, {media} media, {submissions} formulierinzendingen, {teamMembers} teamleden en {users} gebruikers.', '', 'Het bestand is niet versleuteld en bevat persoonsgegevens. Verwachtte niemand deze export, kijk dan in de auditlog en wijzig het wachtwoord van die beheerder.') }
    }
  },
  'alerts.audit-exported': {
    group: 'alerts',
    placeholders: [
      SITE,
      WHO,
      { name: 'format', sample: same('CSV') },
      { name: 'entries', sample: same('250') },
      { name: 'from', sample: same('2026-10-01') },
      { name: 'to', sample: same('2026-10-31') },
      { name: 'sha256', sample: same('9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08') }
    ],
    defaults: {
      en: { subject: '{siteName}: the audit log was exported', body: lines('{who} exported the audit log from the admin as {format}: {entries} entries from {from} to {to}.', 'The file\'s SHA-256: {sha256}', '', 'The file holds personal data: names and the addresses tried at failed sign-ins. If nobody expected this export, look at the audit log and change that admin\'s password.') },
      nl: { subject: '{siteName}: de auditlog is geëxporteerd', body: lines('{who} heeft de auditlog geëxporteerd uit de admin als {format}: {entries} regels van {from} tot en met {to}.', 'De SHA-256 van het bestand: {sha256}', '', 'Het bestand bevat persoonsgegevens: namen en de adressen die bij mislukte aanmeldingen zijn geprobeerd. Verwachtte niemand deze export, kijk dan in de auditlog en wijzig het wachtwoord van die beheerder.') }
    }
  },
  'alerts.plugin-switched-off': {
    group: 'alerts',
    placeholders: [
      WHO,
      { name: 'plugin', required: true, sample: same('newsletter') },
      { name: 'redirects', sample: { en: '3 item page(s) redirect to /contact.', nl: '3 itempagina(\'s) verwijzen door naar /contact.' } }
    ],
    defaults: {
      en: { subject: 'The {plugin} plugin was switched off', body: lines('{who} switched off the {plugin} plugin.', '', '{redirects}', '', 'The plugin\'s data is kept. You can switch it on again, export or uninstall it on the Plugins page of your SHADE admin.') },
      nl: { subject: 'De plug-in {plugin} is uitgezet', body: lines('{who} heeft de plug-in {plugin} uitgezet.', '', '{redirects}', '', 'De gegevens van de plug-in zijn bewaard. Je kunt hem weer aanzetten, exporteren of verwijderen op de pagina Plug-ins in je SHADE-beheer.') }
    }
  }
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
export function sampleValues(placeholders: readonly Pick<EmailPlaceholder, 'name' | 'sample'>[], language: EmailTemplateLanguage): Record<string, string> {
  return Object.fromEntries(placeholders.map(placeholder => [placeholder.name, placeholder.sample[language]]))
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
  language: EmailTemplateLanguage,
  subject: UpdateEmailTemplateInput.shape.subject,
  body: UpdateEmailTemplateInput.shape.body
})
export type SendEmailTemplateTestInput = z.input<typeof SendEmailTemplateTestInput>

/** One email as the Messages screen shows it: per language the text that goes, whether it is edited, and the default. */
export interface EmailTemplateView {
  /** Core's id (`team.invite`) or a plugin's (`<plugin>.<key>`, decision 0010 point 32). */
  id: string
  group: EmailTemplateGroup
  /** Only for a plugin's email: whose it is and what it is called in each language (core's are named in the admin's texts). */
  plugin?: { name: string, title: Record<EmailTemplateLanguage, string>, description: Record<EmailTemplateLanguage, string> }
  placeholders: { name: string, required: boolean, sample: Record<EmailTemplateLanguage, string> }[]
  languages: Record<EmailTemplateLanguage, EmailText & { edited: boolean, updatedAt: string | null, default: EmailText }>
}
