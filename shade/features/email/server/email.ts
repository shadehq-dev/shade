import { count, desc, eq } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../kernel/common.ts'
import { afterCommit, pluginOfContext, systemContext, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { settleDelivery } from '../../../kernel/deliveries.ts'
import { conflict, forbidden, parseInput } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { requireCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { announceJobs, defineQueue, enqueue } from '../../queue/server/index.ts'
import { readProviderSecrets, readProviderSettings, writeProviderSettings, neededBy, registerProviderSetup } from '../../providers/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { EmailLogQuery, EmailMessage, EmailSettings, SendTestEmailInput, UpdateEmailSettingsInput, type EmailLogEntry, type EmailSettingsView } from '../shared/email.ts'
import { createBrevoDriver } from './drivers/brevo.ts'
import { createSmtpDriver } from './drivers/smtp.ts'
import type { EmailDriver } from './drivers/types.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
import { editorLanguages, type EmailLanguage } from './editors.ts'
import { emailLog } from './email.sql.ts'
import { log } from '../../../kernel/log.ts'

/*
 * The email service (decision 0010). Plugins and core call `sendEmail`; the client chooses SMTP or Brevo
 * and enters the settings on the Email screen. Every attempt is logged without its body.
 */

const PROVIDER = 'email'

async function stored(db: DbOrTx): Promise<{ settings: EmailSettings | null, secrets: EmailSettingsView['secrets'] }> {
  const { settings, secrets } = await readProviderSettings(db, PROVIDER)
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
  const secretUnreadable = needed !== null && !(await readProviderSecrets(ctx, PROVIDER, [needed]))[needed]
  return { settings, secrets, configured: isConfigured(settings, secrets) && !secretUnreadable, secretUnreadable }
}

registerProviderSetup({ name: PROVIDER, configured: isEmailConfigured })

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
      const needed = await neededBy(tx, PROVIDER)
      const visitors = needed.providers.includes('user-accounts'), plugins = needed.plugins
      if (visitors && plugins) throw conflict({ key: 'email.errors.neededByAccountsAndPlugin' }, 'Email is still needed by user accounts and a plugin that sends email: switch them off first')
      if (visitors) throw conflict({ key: 'email.errors.neededByAccounts' }, 'Email is still needed by user accounts: switch them off first')
      if (plugins) throw conflict({ key: 'email.errors.neededByPlugin' }, 'Email is still needed by a plugin that sends email: switch it off first')
    }
    const changedSecrets = await writeProviderSettings(tx, ctx, PROVIDER, settings, { smtpPassword, brevoApiKey })
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'provider', targetId: PROVIDER, summary: `Updated the email settings (${settings.driver})`, meta: { secrets: changedSecrets } })
  })
  return getEmailSettings(ctx)
}

async function driverFor(ctx: ServiceContext, settings: EmailSettings): Promise<EmailDriver> {
  if (ctx.mail) return ctx.mail
  const secrets = await readProviderSecrets(ctx, PROVIDER, ['smtpPassword', 'brevoApiKey'])
  if (settings.driver === 'brevo') {
    if (!secrets.brevoApiKey) throw conflict({ key: 'email.errors.noBrevoKey' }, 'Email is not set up: the Brevo API key is missing')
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
 * - A delivery failure (the provider is down, a time-out) is not lost: the log shows it as `retrying`, and the email
 *   waits on the queue (`email.send`, decision 0026), tried again with its backoff, five times. The caller is not
 *   told; it carries on as if the email went out later. With the change it was sent in (`ctx.db` a transaction), it is
 *   kept only when that change is.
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
  if (plugin && options.source !== undefined) throw forbidden({ key: 'email.errors.sourceNotAllowed' }, 'A plugin\'s email is its own: leave out the source, SHADE names the plugin')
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
  if (!settings || (!ctx.mail && !isConfigured(settings, secrets))) throw await refused(conflict({ key: 'email.errors.notSetUp' }, 'Email is not set up'))
  try {
    await (await driverFor(ctx, settings)).send({ ...message, from: { name: settings.fromName, address: settings.fromAddress } })
  } catch (error) {
    const retry = options.retry !== false && !options.link
    const [entry] = await ctx.db.insert(emailLog).values({
      to: message.to,
      subject: message.subject,
      source,
      status: retry ? 'retrying' : 'failed',
      error: reasonOf(error)
    }).returning({ id: emailLog.id })
    if (retry) {
      await enqueue(ctx.db, emailQueue, { logId: entry!.id, message })
      await afterCommit(ctx, () => announceJobs(ctx))
    }
    if (options.retry === false) throw error
    if (!retry) {
      log.warn(`${source} email with a link could not be sent; it is not kept: ${reasonOf(error)}`)
      return
    }
    log.warn(`${source} email could not be sent, will try again: ${reasonOf(error)}`)
    return
  }
  await ctx.db.insert(emailLog).values({ to: message.to, subject: message.subject, source, status: 'sent', error: null })
}

/**
 * The emails tried again (decision 0026; known issue 3.8): a job per email that failed to go out, with its message, on
 * the worker, as the system. Five more tries after the first send (the job's first try and its 4 retries), waiting 1
 * minute and doubling (to an hour); each counts on its log entry, and past the last one the entry is `failed`. The message lives only in the job, cleared once it is finished.
 * An entry no longer `retrying` (erased with its person, decision 0018) is not sent.
 */
export const emailQueue = defineQueue<{ logId: string, message: z.output<typeof EmailMessage> }>({
  name: 'email.send',
  concurrency: 2,
  retries: 4,
  backoffMs: 60_000,
  timeoutMs: 30_000,
  handle: async (ctx, { logId, message }, { attempt }) => {
    const [entry] = await ctx.db.select({ status: emailLog.status }).from(emailLog).where(eq(emailLog.id, logId))
    if (entry?.status !== 'retrying') return
    try {
      const { settings, secrets } = await stored(ctx.db)
      if (!settings || (!ctx.mail && !isConfigured(settings, secrets))) throw new Error('Email is not set up')
      await (await driverFor(ctx, settings)).send({ ...message, from: { name: settings.fromName, address: settings.fromAddress } })
    } catch (error) {
      await settleDelivery(ctx.db, emailLog, eq(emailLog.id, logId), { attempts: attempt + 1, error: reasonOf(error) }, { status: 'retrying' })
      throw error
    }
    // An email that went out is sent, also when a slower try gave the entry up meanwhile: what happened wins. Never over
    // an entry already sent (a try that finishes twice).
    await settleDelivery(ctx.db, emailLog, eq(emailLog.id, logId), { status: 'sent', error: null, attempts: attempt + 1 }, { status: ['retrying', 'failed'] })
  },
  giveUp: async (ctx, { logId }, error) => {
    await settleDelivery(ctx.db, emailLog, eq(emailLog.id, logId), { status: 'failed', error: reasonOf(error) }, { status: 'retrying' })
  }
})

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
    if (error instanceof Error && error.name !== 'ShadeError') throw conflict({ key: 'email.errors.sendingFailed', params: { reason: error.message } }, `Sending failed: ${error.message}`)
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
      createdAt: toIso(row.createdAt)
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}
