import { registerCoreSchedule } from '../../../kernel/schedules/registry'
import { and, asc, count, desc, eq, lte } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../kernel/common'
import { pluginOfContext, systemContext, type ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { conflict, forbidden, parseInput } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { requireCapability } from '../../../kernel/plugins/capabilities'
import { pageOf, toIso } from '../../../kernel/service-helpers'
import { recordAudit } from '../../audit/server'
import { readCapabilitySecrets, readCapabilitySettings, writeCapabilitySettings, neededBy, registerCapabilitySetup } from '../../capabilities/server'
import { readSiteSettings } from '../../settings/server'
import { EmailLogQuery, EmailMessage, EmailSettings, SendTestEmailInput, UpdateEmailSettingsInput, type EmailLogEntry, type EmailSettingsView } from '../shared/email'
import { createBrevoDriver } from './drivers/brevo'
import { createSmtpDriver } from './drivers/smtp'
import type { EmailDriver } from './drivers/types'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data'
import { editorLanguages, type EmailLanguage } from './editors'
import { emailLog } from './email.sql'

/*
 * The email service (decision 0010). Plugins and core call `sendEmail`; the client chooses SMTP or Brevo
 * and enters the settings on the Email screen. Every attempt is logged without its body.
 */

const CAPABILITY = 'email'

async function stored(db: DbOrTx): Promise<{ settings: EmailSettings | null, secrets: EmailSettingsView['secrets'] }> {
  const { settings, secrets } = await readCapabilitySettings(db, CAPABILITY)
  const parsed = EmailSettings.safeParse(settings)
  return { settings: parsed.success ? parsed.data : null, secrets: { smtpPassword: !!secrets.smtpPassword, brevoApiKey: !!secrets.brevoApiKey } }
}

const isConfigured = (settings: EmailSettings | null, secrets: EmailSettingsView['secrets']): boolean =>
  !!settings && (settings.driver === 'brevo' ? secrets.brevoApiKey : !!settings.smtp.host)

/** True when email can be sent (other services and plugins check it for "needs setup"). */
export async function isEmailConfigured(db: DbOrTx): Promise<boolean> {
  const { settings, secrets } = await stored(db)
  return isConfigured(settings, secrets)
}

/**
 * The email settings, without secrets. Permission: `settings.read`. The stored secret the driver needs is also
 * opened (with the vault): one that can no longer be read counts as missing (`secretUnreadable`).
 */
export async function getEmailSettings(ctx: ServiceContext): Promise<EmailSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  const { settings, secrets } = await stored(ctx.db)
  const needed = settings?.driver === 'brevo' ? (secrets.brevoApiKey ? 'brevoApiKey' : null) : (settings && secrets.smtpPassword ? 'smtpPassword' : null)
  const secretUnreadable = needed !== null && !(await readCapabilitySecrets(ctx, CAPABILITY, [needed]))[needed]
  return { settings, secrets, configured: isConfigured(settings, secrets) && !secretUnreadable, secretUnreadable }
}

registerCapabilitySetup({ name: CAPABILITY, configured: isEmailConfigured })

/**
 * Saves the email settings. Permission: `settings.update`. Secrets: a string replaces the stored one, `null`
 * removes it, absent keeps it. Audit `settings.update` naming the changed secrets, never their values.
 * CONFLICT when the change leaves email unusable while something needs it (decision 6): user accounts, or a
 * plugin that sends email, must be switched off first.
 */
export async function updateEmailSettings(ctx: ServiceContext, input: z.input<typeof UpdateEmailSettingsInput>): Promise<EmailSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const { smtpPassword, brevoApiKey, ...settings } = parseInput(UpdateEmailSettingsInput, input)
  await ctx.db.transaction(async (tx) => {
    const before = await stored(tx)
    const after = {
      smtpPassword: smtpPassword === undefined ? before.secrets.smtpPassword : !!smtpPassword,
      brevoApiKey: brevoApiKey === undefined ? before.secrets.brevoApiKey : !!brevoApiKey
    }
    if (isConfigured(before.settings, before.secrets) && !isConfigured(settings, after)) {
      // Fixed messages, so the admin can show them in Dutch too.
      const needed = await neededBy(tx, CAPABILITY)
      const visitors = needed.capabilities.includes('user-accounts'), plugins = needed.plugins
      if (visitors && plugins) throw conflict('Email is still needed by user accounts and a plugin that sends email: switch them off first')
      if (visitors) throw conflict('Email is still needed by user accounts: switch them off first')
      if (plugins) throw conflict('Email is still needed by a plugin that sends email: switch it off first')
    }
    const changedSecrets = await writeCapabilitySettings(tx, ctx, CAPABILITY, settings, { smtpPassword, brevoApiKey })
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'service', targetId: CAPABILITY, summary: `Updated the email settings (${settings.driver})`, meta: { secrets: changedSecrets } })
  })
  return getEmailSettings(ctx)
}

async function driverFor(ctx: ServiceContext, settings: EmailSettings): Promise<EmailDriver> {
  if (ctx.mail) return ctx.mail
  const secrets = await readCapabilitySecrets(ctx, CAPABILITY, ['smtpPassword', 'brevoApiKey'])
  if (settings.driver === 'brevo') {
    if (!secrets.brevoApiKey) throw conflict('Email is not set up: the Brevo API key is missing')
    return createBrevoDriver({ apiKey: secrets.brevoApiKey })
  }
  return createSmtpDriver({ ...settings.smtp, password: secrets.smtpPassword ?? null })
}

/** The languages emails to the business are written in (decision 0018). */
export type { EmailLanguage }

/**
 * Splits the addresses of an email to the business by the language to write it in: an editor's own admin language
 * when the address belongs to one who chose it, otherwise the site's default language (Dutch when it is Dutch,
 * English otherwise). Groups keep the order the addresses came in; empty groups are left out.
 */
export async function languageGroups(db: DbOrTx, recipients: readonly string[]): Promise<{ language: EmailLanguage, to: string[] }[]> {
  if (!recipients.length) return []
  const lower = recipients.map(address => address.trim().toLowerCase())
  const [site, chosen] = await Promise.all([readSiteSettings(db), editorLanguages().byEmail(db, lower)])
  const fallback: EmailLanguage = site.languages.default.startsWith('nl') ? 'nl' : 'en'
  const groups = new Map<EmailLanguage, string[]>()
  recipients.forEach((address, index) => {
    const language = chosen.get(lower[index]!) ?? fallback
    groups.set(language, [...(groups.get(language) ?? []), address])
  })
  return [...groups].map(([language, to]) => ({ language, to }))
}

/**
 * Sends one email per language to `recipients` (`languageGroups`: an editor's own admin language, else the site's
 * default), each composed by `compose` for its language: the business's side of a form, an order or a booking. Sends
 * nothing without recipients. As `sendEmail` otherwise (`options`).
 */
export async function sendEmailInLanguages(ctx: ServiceContext, recipients: readonly string[], compose: (language: EmailLanguage) => Omit<z.input<typeof EmailMessage>, 'to'>, options: SendEmailOptions = {}): Promise<void> {
  for (const { language, to } of await languageGroups(ctx.db, recipients)) await sendEmail(ctx, { ...compose(language), to }, options)
}

/** Waits before each next attempt of a failed email (known issue 3.8): 1 and 5 minutes, half an hour, 2 and 12 hours. */
export const EMAIL_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 12 * 60 * 60_000] as const

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

/** What `sendEmail` takes besides the message; `source` is core's own label, never a plugin's. */
export interface SendEmailOptions {
  /** Core's label for the Email screen (`forms`, `test`, `alerts`); refused with a plugin's context. */
  source?: string
  retry?: boolean
  link?: boolean
}

/**
 * Sends one plain-text email. A plugin's needs its `email` capability; core's own needs `email.send` (decision 0027),
 * which the system holds: services send core's mail as the system (`systemContext`), after their own checks. CONFLICT
 * when email is not set up.
 * - Who sent it is the email's `source` on the Email screen. A plugin's email is the plugin's own: SHADE takes its
 *   name from the context it gave the plugin's code, and refuses a `source` the plugin names itself (FORBIDDEN).
 *   Core's own mail names its label in `source`.
 * - A delivery failure (the provider is down, a time-out) is not lost: the email waits in the log as `retrying`,
 *   with its message, and `retryEmails` tries again on the schedule of `EMAIL_RETRY_DELAYS_MS`. The caller is not
 *   told; it carries on as if the email went out later.
 * - `retry: false` (the test email) is never retried: its failure is thrown, so the admin sees what is wrong with
 *   the settings. The source is only a label: no source changes how an email is sent.
 * - `link: true` marks a message that carries a sign-in, reset or confirmation link. It is never stored: a delivery
 *   failure is logged as `failed` without the message (the person asks for a new link), so the log never holds a
 *   working link.
 * - A refusal before sending (not set up, an invalid message) is logged as `failed` too, then thrown, so the Email
 *   screen shows mails that never left.
 */
export async function sendEmail(ctx: ServiceContext, input: z.input<typeof EmailMessage>, options: SendEmailOptions = {}): Promise<void> {
  // A plugin sends email only with the email capability (decision 0008); core's own mail passes.
  await requireCapability(ctx, 'email')
  const plugin = pluginOfContext(ctx)
  if (!plugin) assertCan(ctx.actor, 'email.send')
  if (plugin && options.source !== undefined) throw forbidden('A plugin\'s email is its own: leave out the source, SHADE names the plugin')
  const source = plugin ?? options.source
  if (!source) throw new Error('Core\'s own email names its source')
  const refused = async (error: unknown) => {
    const raw = (input ?? {}) as { to?: unknown, subject?: unknown }
    await ctx.db.insert(emailLog).values({
      to: Array.isArray(raw.to) ? raw.to.filter((value): value is string => typeof value === 'string').slice(0, 50) : [],
      subject: typeof raw.subject === 'string' ? raw.subject.slice(0, 200) : '',
      source,
      status: 'failed',
      error: reasonOf(error)
    })
    return error
  }
  let message: z.output<typeof EmailMessage>
  try {
    message = parseInput(EmailMessage, input)
  } catch (error) {
    throw await refused(error)
  }
  const { settings, secrets } = await stored(ctx.db)
  if (!settings || (!ctx.mail && !isConfigured(settings, secrets))) throw await refused(conflict('Email is not set up'))
  try {
    await (await driverFor(ctx, settings)).send({ ...message, from: { name: settings.fromName, address: settings.fromAddress } })
  } catch (error) {
    const retry = options.retry !== false && !options.link
    await ctx.db.insert(emailLog).values({
      to: message.to,
      subject: message.subject,
      source,
      status: retry ? 'retrying' : 'failed',
      error: reasonOf(error),
      ...(retry ? { message, nextAttemptAt: new Date(Date.now() + EMAIL_RETRY_DELAYS_MS[0]) } : {})
    })
    if (options.retry === false) throw error
    if (!retry) {
      console.warn(`[email] ${source} email with a link could not be sent; it is not kept: ${reasonOf(error)}`)
      return
    }
    console.warn(`[email] ${source} email could not be sent, will try again: ${reasonOf(error)}`)
    return
  }
  await ctx.db.insert(emailLog).values({ to: message.to, subject: message.subject, source, status: 'sent', error: null })
}

/**
 * Tries the emails that are due again (the `email.retry` job, every minute; at most 20 per run). A success marks the
 * entry `sent`; a failure waits for the next delay, and after the last one the entry is `failed`. Either way the
 * message is cleared once it is no longer waiting. Needs `settings.update` (the system runs it). Nothing happens
 * while email is not set up.
 */
export async function retryEmails(ctx: ServiceContext, now = new Date()): Promise<{ sent: number, failed: number }> {
  assertCan(ctx.actor, 'settings.update')
  const { settings, secrets } = await stored(ctx.db)
  if (!settings || (!ctx.mail && !isConfigured(settings, secrets))) return { sent: 0, failed: 0 }
  const due = await ctx.db.select().from(emailLog)
    .where(and(eq(emailLog.status, 'retrying'), lte(emailLog.nextAttemptAt, now)))
    .orderBy(asc(emailLog.nextAttemptAt))
    .limit(20)
  const result = { sent: 0, failed: 0 }
  for (const entry of due) {
    if (!entry.message) continue
    try {
      await (await driverFor(ctx, settings)).send({ ...entry.message, from: { name: settings.fromName, address: settings.fromAddress } })
      await ctx.db.update(emailLog).set({ status: 'sent', error: null, message: null, nextAttemptAt: null, attempts: entry.attempts + 1 }).where(eq(emailLog.id, entry.id))
      result.sent++
    } catch (error) {
      const delay = EMAIL_RETRY_DELAYS_MS[entry.attempts]
      await ctx.db.update(emailLog).set({
        attempts: entry.attempts + 1,
        error: reasonOf(error),
        ...(delay === undefined ? { status: 'failed', message: null, nextAttemptAt: null } : { nextAttemptAt: new Date(now.getTime() + delay) })
      }).where(eq(emailLog.id, entry.id))
      if (delay === undefined) result.failed++
    }
  }
  return result
}

/** The job that retries failed emails: started with the other jobs, on the worker container role only. */
export const EMAIL_RETRY_SCHEDULE = {
  name: 'email.retry',
  intervalMs: 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await retryEmails(ctx)
  }
}

/** Sends a test email to check the settings. Permission: `settings.update`. Errors come back readable. */
export async function sendTestEmail(ctx: ServiceContext, input: z.input<typeof SendTestEmailInput>): Promise<{ ok: true }> {
  assertCan(ctx.actor, 'settings.update')
  const { to } = parseInput(SendTestEmailInput, input)
  // In the admin language of whoever sends it.
  const words = (ctx.actor ? await editorLanguages().byId(ctx.db, ctx.actor.id) : null) === 'nl'
    ? { subject: 'SHADE-testmail', text: 'Dit is een testmail van je SHADE-site. E-mail werkt.' }
    : { subject: 'SHADE test email', text: 'This is a test email from your SHADE site. Email works.' }
  try {
    await sendEmail(systemContext(ctx, 'test', ctx.via), { to: [to], ...words }, { source: 'test', retry: false })
  } catch (error) {
    if (error instanceof Error && error.name !== 'ShadeError') throw conflict(`Sending failed: ${error.message}`)
    throw error
  }
  return { ok: true }
}

/** The email log, newest first: who got what. Permission: `private.read`. */
export async function listEmailLog(ctx: ServiceContext, query: z.input<typeof EmailLogQuery>): Promise<Paginated<EmailLogEntry>> {
  assertCan(ctx.actor, 'private.read')
  const parsed = parseInput(EmailLogQuery, query)
  const { limit, offset } = pageOf(parsed)
  const where = parsed.status ? eq(emailLog.status, parsed.status) : undefined
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(emailLog).where(where).orderBy(desc(emailLog.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(emailLog).where(where)
  ])
  return {
    items: rows.map(row => ({
      id: row.id,
      to: row.to,
      subject: row.subject,
      source: row.source,
      status: row.status as 'sent' | 'failed' | 'retrying',
      error: row.error,
      attempts: row.attempts,
      nextAttemptAt: row.status === 'retrying' && row.nextAttemptAt ? toIso(row.nextAttemptAt) : null,
      createdAt: toIso(row.createdAt)
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}

// The worker runs it with core's other schedules (`coreSchedules`).
registerCoreSchedule(EMAIL_RETRY_SCHEDULE)
