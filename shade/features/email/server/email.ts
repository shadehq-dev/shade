import { and, asc, count, desc, eq, inArray, lte } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import { tables, type DbOrTx } from '../../../platform/db'
import { conflict, parseInput } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { pageOf, toIso } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server/audit'
import { readServiceSecrets, readServiceSettings, writeServiceSettings } from '../../services/server/settings'
import { readSiteSettings } from '../../settings/server/settings'
import { EmailLogQuery, EmailMessage, EmailSettings, SendTestEmailInput, UpdateEmailSettingsInput, type EmailLogEntry, type EmailSettingsView } from '../shared/email'
import { createBrevoDriver } from './drivers/brevo'
import { createSmtpDriver } from './drivers/smtp'
import type { EmailDriver } from './drivers/types'

/*
 * The email service (decisions 0012, 0020). Plugins and core call `sendEmail`; the client chooses SMTP or Brevo
 * and enters the settings on the Email screen. Every attempt is logged without its body.
 */

const SERVICE = 'email'

async function stored(db: DbOrTx): Promise<{ settings: EmailSettings | null, secrets: EmailSettingsView['secrets'] }> {
  const { settings, secrets } = await readServiceSettings(db, SERVICE)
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

/** The email settings, without secrets. Permission: `settings.read`. */
export async function getEmailSettings(ctx: ServiceContext): Promise<EmailSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  const { settings, secrets } = await stored(ctx.db)
  return { settings, secrets, configured: isConfigured(settings, secrets) }
}

/**
 * Saves the email settings. Permission: `settings.update`. Secrets: a string replaces the stored one, `null`
 * removes it, absent keeps it. Audit `settings.update` naming the changed secrets, never their values.
 */
export async function updateEmailSettings(ctx: ServiceContext, input: z.input<typeof UpdateEmailSettingsInput>): Promise<EmailSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const { smtpPassword, brevoApiKey, ...settings } = parseInput(UpdateEmailSettingsInput, input)
  await ctx.db.transaction(async (tx) => {
    const changedSecrets = await writeServiceSettings(tx, ctx, SERVICE, settings, { smtpPassword, brevoApiKey })
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'service', targetId: SERVICE, summary: `Updated the email settings (${settings.driver})`, meta: { secrets: changedSecrets } })
  })
  return getEmailSettings(ctx)
}

async function driverFor(ctx: ServiceContext, settings: EmailSettings): Promise<EmailDriver> {
  if (ctx.mail) return ctx.mail
  const secrets = await readServiceSecrets(ctx, SERVICE, ['smtpPassword', 'brevoApiKey'])
  if (settings.driver === 'brevo') {
    if (!secrets.brevoApiKey) throw conflict('Email is not set up: the Brevo API key is missing')
    return createBrevoDriver({ apiKey: secrets.brevoApiKey })
  }
  return createSmtpDriver({ ...settings.smtp, password: secrets.smtpPassword ?? null })
}

/** The languages emails to the business are written in (decision 0019). */
export type EmailLanguage = 'en' | 'nl'

/**
 * Splits the addresses of an email to the business by the language to write it in: an editor's own admin language
 * when the address belongs to one who chose it, otherwise the site's default language (Dutch when it is Dutch,
 * English otherwise). Groups keep the order the addresses came in; empty groups are left out.
 */
export async function languageGroups(db: DbOrTx, recipients: readonly string[]): Promise<{ language: EmailLanguage, to: string[] }[]> {
  if (!recipients.length) return []
  const lower = recipients.map(address => address.trim().toLowerCase())
  const [site, users] = await Promise.all([
    readSiteSettings(db),
    db.select({ email: tables.users.email, locale: tables.users.locale }).from(tables.users).where(inArray(tables.users.email, lower))
  ])
  const fallback: EmailLanguage = site.languages.default.startsWith('nl') ? 'nl' : 'en'
  const chosen = new Map(users.flatMap(user => (user.locale === 'nl' || user.locale === 'en' ? [[user.email, user.locale as EmailLanguage]] : [])))
  const groups = new Map<EmailLanguage, string[]>()
  recipients.forEach((address, index) => {
    const language = chosen.get(lower[index]!) ?? fallback
    groups.set(language, [...(groups.get(language) ?? []), address])
  })
  return [...groups].map(([language, to]) => ({ language, to }))
}

/** Waits before each next attempt of a failed email (known issue 3.8): 1 and 5 minutes, half an hour, 2 and 12 hours. */
export const EMAIL_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 12 * 60 * 60_000] as const

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

/**
 * Sends one plain-text email for `source` (`contact-form`, `test`). No permission check: callers are services
 * that checked their own. CONFLICT when email is not set up.
 * - A delivery failure (the provider is down, a time-out) is not lost: the email waits in the log as `retrying`,
 *   with its message, and `retryEmails` tries again on the schedule of `EMAIL_RETRY_DELAYS_MS`. The caller is not
 *   told; it carries on as if the email went out later.
 * - The test email is never retried: its failure is thrown, so the admin sees what is wrong with the settings.
 */
export async function sendEmail(ctx: ServiceContext, input: z.input<typeof EmailMessage>, source: string): Promise<void> {
  const message = parseInput(EmailMessage, input)
  const { settings, secrets } = await stored(ctx.db)
  if (!settings || (!ctx.mail && !isConfigured(settings, secrets))) throw conflict('Email is not set up')
  try {
    await (await driverFor(ctx, settings)).send({ ...message, from: { name: settings.fromName, address: settings.fromAddress } })
  } catch (error) {
    const retry = source !== 'test'
    await ctx.db.insert(tables.emailLog).values({
      to: message.to,
      subject: message.subject,
      source,
      status: retry ? 'retrying' : 'failed',
      error: reasonOf(error),
      ...(retry ? { message, nextAttemptAt: new Date(Date.now() + EMAIL_RETRY_DELAYS_MS[0]) } : {})
    })
    if (!retry) throw error
    console.warn(`[email] ${source} email could not be sent, will try again: ${reasonOf(error)}`)
    return
  }
  await ctx.db.insert(tables.emailLog).values({ to: message.to, subject: message.subject, source, status: 'sent', error: null })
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
  const due = await ctx.db.select().from(tables.emailLog)
    .where(and(eq(tables.emailLog.status, 'retrying'), lte(tables.emailLog.nextAttemptAt, now)))
    .orderBy(asc(tables.emailLog.nextAttemptAt))
    .limit(20)
  const result = { sent: 0, failed: 0 }
  for (const entry of due) {
    if (!entry.message) continue
    try {
      await (await driverFor(ctx, settings)).send({ ...entry.message, from: { name: settings.fromName, address: settings.fromAddress } })
      await ctx.db.update(tables.emailLog).set({ status: 'sent', error: null, message: null, nextAttemptAt: null, attempts: entry.attempts + 1 }).where(eq(tables.emailLog.id, entry.id))
      result.sent++
    } catch (error) {
      const delay = EMAIL_RETRY_DELAYS_MS[entry.attempts]
      await ctx.db.update(tables.emailLog).set({
        attempts: entry.attempts + 1,
        error: reasonOf(error),
        ...(delay === undefined ? { status: 'failed', message: null, nextAttemptAt: null } : { nextAttemptAt: new Date(now.getTime() + delay) })
      }).where(eq(tables.emailLog.id, entry.id))
      if (delay === undefined) result.failed++
    }
  }
  return result
}

/** The job that retries failed emails: started with the other jobs, on the API's admin role only. */
export const EMAIL_RETRY_JOB = {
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
  try {
    await sendEmail(ctx, { to: [to], subject: 'SHADE test email', text: 'This is a test email from your SHADE site. Email works.' }, 'test')
  } catch (error) {
    if (error instanceof Error && error.name !== 'ShadeError') throw conflict(`Sending failed: ${error.message}`)
    throw error
  }
  return { ok: true }
}

/** The email log, newest first. Permission: `settings.read`. */
export async function listEmailLog(ctx: ServiceContext, query: z.input<typeof EmailLogQuery>): Promise<Paginated<EmailLogEntry>> {
  assertCan(ctx.actor, 'settings.read')
  const parsed = parseInput(EmailLogQuery, query)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(tables.emailLog).orderBy(desc(tables.emailLog.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(tables.emailLog)
  ])
  return {
    items: rows.map(row => ({ id: row.id, to: row.to, subject: row.subject, source: row.source, status: row.status as 'sent' | 'failed' | 'retrying', error: row.error, attempts: row.attempts, createdAt: toIso(row.createdAt) })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}
