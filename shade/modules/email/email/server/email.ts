import { openBreakerIn } from '../../../../kernel/breaker.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { count, desc, eq } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import type * as z from 'zod'
import type { Paginated } from '../../../../kernel/common.ts'
import { afterCommit, moduleOfContext, systemContext, type ServiceContext, withDb, inTransaction } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { settleDelivery } from '../../../../kernel/deliveries.ts'
import { conflict, forbidden, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { requireCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import { announceJobs, defineQueue, enqueue } from '../../../../kernel/queue/queue.ts'
import { lockProviderSettings, readProviderSecrets, readProviderSettings, writeProviderSettings, neededBy, registerProviderSetup, withProviderLock } from '../../../../kernel/providers/index.ts'
import { readSiteSettings } from '../../../settings/settings/server/index.ts'
import { EmailLogQuery, EmailMessage, SendTestEmailInput, UpdateEmailSettingsInput, type EmailLogEntry, type EmailSettings, type EmailSettingsView, type SendEmailResult } from '../shared/email.ts'
import { EmailRejectedError, type SentEmail } from '../../../../kernel/ports.ts'
import { mailPort } from '../../../../kernel/service-ports.ts'
import { randomBytes } from 'node:crypto'
import { confirmedAmong } from './bulk-lists.ts'
import { objectedAmong } from './objections.ts'
import { emailEventSeenLately, liftAfterLinkDelivery, recordSuppression, suppressedAmong } from './suppressions.ts'
import { hasRoom } from '../../../../modules/operations/limits/server/index.ts'
// What counts toward the emails-per-day limit (decision 0004 point 15).
import './limit-counts.ts'
import { driverFor, isConfigured, PROVIDER, stored, WEBHOOK_SECRET } from './drivers/chosen.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
// Bounces and complaints (decision 0013 point 22): the webhook's confirmations and the hourly run.
import './events.ts'
import { contactLanguages, editorLanguages, type EmailLanguage } from './editors.ts'
import { emailLog } from './email.sql.ts'
import { log } from '../../../../kernel/log.ts'
import { coreCatalogue, messagesFrom } from '../../../../kernel/messages.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The email service (decision 0013). Modules and core call `sendEmail`; the client chooses SMTP or Brevo
 * and enters the settings on the Email screen. Every attempt is logged without its body.
 */

/** True when email can be sent (other services and modules check it for "needs setup"). */
export async function isEmailConfigured(ctx: DataContext): Promise<boolean> {
  const { settings, secrets } = await stored(db(ctx))
  return isConfigured(settings, secrets)
}

/**
 * The email settings, without secrets. Permission: `settings.read`. The stored secret the driver needs is also
 * opened (with the vault): one that can no longer be read counts as missing (`secretUnreadable`).
 */
export async function getEmailSettings(ctx: ServiceContext): Promise<EmailSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  const { settings, secrets } = await stored(db(ctx))
  const needed = settings?.driver === 'brevo' ? (secrets.brevoApiKey ? 'brevoApiKey' : null) : (settings && secrets.smtpPassword ? 'smtpPassword' : null)
  const secretUnreadable = needed !== null && !(await readProviderSecrets(ctx, PROVIDER, [needed]))[needed]
  const webhook = settings?.driver === 'brevo'
    ? { set: !!(await readProviderSecrets(ctx, PROVIDER, [WEBHOOK_SECRET]))[WEBHOOK_SECRET], address: null, eventLately: await emailEventSeenLately(ctx.cache) }
    : null
  return { settings, secrets, configured: isConfigured(settings, secrets) && !secretUnreadable, secretUnreadable, webhook }
}

/** The webhook's address for a token: on the account API, which Brevo reaches (`ctx.accountUrl`). */
const webhookAddress = (ctx: ServiceContext, token: string) => `${(ctx.accountUrl ?? '').replace(/\/+$/, '')}/api/v1/account/email/events/${token}`

/** A new random token, sealed; the address is in this answer only. The settings are read under their lock, and kept. */
async function newWebhookToken(tx: DbOrTx, ctx: ServiceContext): Promise<string> {
  const token = randomBytes(24).toString('base64url')
  await lockProviderSettings(tx, PROVIDER)
  await writeProviderSettings(tx, ctx, PROVIDER, (await readProviderSettings(tx, PROVIDER)).settings ?? {}, { [WEBHOOK_SECRET]: token })
  return token
}

/**
 * A new webhook address for Brevo, replacing the old one (which stops working at once): for when the address was lost
 * or leaked. Permission: `settings.update`; audited. CONFLICT unless Brevo is the driver.
 */
export async function renewEmailWebhook(ctx: ServiceContext): Promise<EmailSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const token = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Locked before it reads: a settings change saved meanwhile is kept (the concurrency pass).
    await lockProviderSettings(tx, PROVIDER)
    const { settings } = await stored(tx)
    if (settings?.driver !== 'brevo') throw conflict({ key: 'email.errors.webhookBrevoOnly' }, 'Only Brevo reports bounces to a webhook')
    const made = await newWebhookToken(tx, ctx)
    await recordAudit(withDb(ctx, tx), ctx, { action: 'settings.update', targetType: 'provider', targetId: PROVIDER, summary: 'Made a new webhook address for Brevo', meta: { secrets: [WEBHOOK_SECRET] } })
    return made
  })
  const view = await getEmailSettings(ctx)
  return { ...view, webhook: { set: true, address: webhookAddress(ctx, token), eventLately: view.webhook?.eventLately ?? false } }
}

registerProviderSetup({ name: PROVIDER, configured: own(db => isEmailConfigured({ db })), importSettings: (ctx, settings) => updateEmailSettings(ctx, settings as z.input<typeof UpdateEmailSettingsInput>) })

/**
 * Saves the email settings. Permission: `settings.update`. Secrets: a string replaces the stored one, `null`
 * removes it, absent keeps it. Audit `settings.update` naming the changed secrets, never their values.
 * CONFLICT when the change leaves email unusable while something needs it (decision 6): accounts, or a
 * module that sends email, must be switched off first. Checked and written under the provider lock (decision 0013).
 */
export async function updateEmailSettings(ctx: ServiceContext, input: z.input<typeof UpdateEmailSettingsInput>): Promise<EmailSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const { smtpPassword, brevoApiKey, ...settings } = parseInput(UpdateEmailSettingsInput, input)
  const token = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await withProviderLock(tx)
    // Read under the lock: of two saves choosing Brevo at once, only the first makes the address (the concurrency pass).
    const hadToken = !!(await readProviderSecrets({ db: tx, vault: ctx.vault }, PROVIDER, [WEBHOOK_SECRET]))[WEBHOOK_SECRET]
    const before = await stored(tx)
    const after = {
      smtpPassword: smtpPassword === undefined ? before.secrets.smtpPassword : !!smtpPassword,
      brevoApiKey: brevoApiKey === undefined ? before.secrets.brevoApiKey : !!brevoApiKey
    }
    if (isConfigured(before.settings, before.secrets) && !isConfigured(settings, after)) {
      // Fixed messages, so the admin can show them in Dutch too.
      const needed = await neededBy(tx, PROVIDER)
      const visitors = needed.providers.includes('accounts'), plugins = needed.plugins
      if (visitors && plugins) throw conflict({ key: 'email.errors.neededByAccountsAndModule' }, 'Email is still needed by accounts and a plugin that sends email: switch them off first')
      if (visitors) throw conflict({ key: 'email.errors.neededByAccounts' }, 'Email is still needed by accounts: switch them off first')
      if (plugins) throw conflict({ key: 'email.errors.neededByModule' }, 'Email is still needed by a plugin that sends email: switch it off first')
    }
    const changedSecrets = await writeProviderSettings(tx, ctx, PROVIDER, settings, { smtpPassword, brevoApiKey })
    // Brevo reports bounces to a webhook (decision 0013 point 22): its address is made once, when Brevo is chosen.
    const made = settings.driver === 'brevo' && !hadToken
      ? await newWebhookToken(tx, ctx)
      : null
    await recordAudit(withDb(ctx, tx), ctx, { action: 'settings.update', targetType: 'provider', targetId: PROVIDER, summary: `Updated the email settings (${settings.driver})`, meta: { secrets: made ? [...changedSecrets, WEBHOOK_SECRET] : changedSecrets } })
    return made
  })
  const view = await getEmailSettings(ctx)
  return token ? { ...view, webhook: { set: true, address: webhookAddress(ctx, token), eventLately: view.webhook?.eventLately ?? false } } : view
}

/** A language emails to the business are written in: a tag (decision 0017). */
export type { EmailLanguage }

/**
 * Splits the addresses of an email by the language to write it in, a tag: an editor's own admin language when the
 * address belongs to one who chose it, else the language a contact with that address last used (`nl`, `en-GB`), else
 * the site's default language. Groups keep the order the addresses came in; empty groups are left out.
 */
export async function languageGroups(ctx: DataContext, recipients: readonly string[]): Promise<{ language: EmailLanguage, to: string[] }[]> {
  if (!recipients.length) return []
  const lower = recipients.map(address => address.trim().toLowerCase())
  const [site, chosen, used] = await Promise.all([readSiteSettings(ctx), editorLanguages().byEmail(db(ctx), lower), contactLanguages()(db(ctx), lower)])
  const fallback = site.languages.default
  const groups = new Map<EmailLanguage, string[]>()
  recipients.forEach((address, index) => {
    const language = chosen.get(lower[index]!) ?? used.get(lower[index]!) ?? fallback
    groups.set(language, [...(groups.get(language) ?? []), address])
  })
  return [...groups].map(([language, to]) => ({ language, to }))
}

/**
 * Sends one email per language to `recipients` (`languageGroups`: an editor's own admin language, else a contact's
 * last used language, else the site's default; a tag), each composed by `compose` for its language: the business's side of a form, an order or a booking. Sends
 * nothing without recipients. As `sendEmail` otherwise (`options`).
 */
export async function sendEmailInLanguages(ctx: ServiceContext, recipients: readonly string[], compose: (language: EmailLanguage) => Omit<z.input<typeof EmailMessage>, 'to'>, options: SendEmailOptions = {}): Promise<SendEmailResult> {
  const result: SendEmailResult = { sent: [], suppressed: [], limited: false }
  for (const { language, to } of await languageGroups(ctx, recipients)) {
    const one = await sendEmail(ctx, { ...compose(language), to }, options)
    result.sent.push(...one.sent)
    result.suppressed.push(...one.suppressed)
    result.limited ||= one.limited
  }
  return result
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

/** What `sendEmail` takes besides the message; `source` is core's own label, never a module's. */
export interface SendEmailOptions {
  /** Core's label for the Email screen (`test`, `alerts`); refused with a module's context. */
  source?: string
  retry?: boolean
  link?: boolean
}

/**
 * Sends one plain-text email. A module's needs its `email` capability; core's own needs `email.send` (decision 0010 point 16),
 * which the system holds: services send core's mail as the system (`systemContext`), after their own checks. CONFLICT
 * when email is not set up.
 * - Who sent it is the email's `source` on the Email screen. A module's email is the module's own: SHADE takes its
 *   name from the context it gave the module's code, and refuses a `source` the module names itself (FORBIDDEN).
 *   Core's own mail names its label in `source`.
 * - A delivery failure (the provider is down, a time-out) is not lost: the log shows it as `retrying`, and the email
 *   waits on the queue (`email.send`, decision 0007 point 8), tried again with its backoff, five times. The caller is not
 *   told; it carries on as if the email went out later. With the change it was sent in (`ctx.db` a transaction), it is
 *   kept only when that change is.
 * - `retry: false` (the test email) is never retried: its failure is thrown, so the admin sees what is wrong with
 *   the settings. The source is only a label: no source changes how an email is sent.
 * - `link: true` marks a message that carries a sign-in, reset or confirmation link. It is never stored: a delivery
 *   failure is logged as `failed` without the message (the person asks for a new link), so the log never holds a
 *   working link.
 * - A refusal before sending (not set up, an invalid message) is logged as `failed` too, then thrown, so the Email
 *   screen shows mails that never left.
 * - Blocked addresses (decision 0013 point 22) are skipped, unless the mail has a link: the others still get it, and one with
 *   nobody left is not sent (`suppressed` in the log). It never throws for a blocked address: the result says who was
 *   skipped. A link mail that went out lifts a hard or soft bounce of its addresses; a complaint stays.
 * - A mail server's permanent refusal (an SMTP 5xx) is a hard bounce: those addresses are blocked and it is not tried again.
 */
/** Core's own account and security mail, never held back by the emails-per-day limit (decision 0004 point 15.4). */
const LIMIT_EXEMPT: ReadonlySet<string> = new Set(['alerts', 'test', 'invitation', 'password-reset', 'email-change', 'accounts', 'backups', 'packages'])

export async function deliverEmail(ctx: ServiceContext, input: z.input<typeof EmailMessage>, options: SendEmailOptions = {}, bulk?: BulkDelivery): Promise<SendEmailResult> {
  // Mail leaves at once and cannot be called back: sent from inside a transaction that then rolls back, it would go out for a change that never happened.
  if (db(ctx) instanceof PgTransaction) throw new Error('Email is sent outside a transaction: send it from afterCommit, or after the transaction')
  const plugin = await assertMaySend(ctx, options)
  const source = plugin ?? options.source
  if (!source) throw new Error('Core\'s own email names its source')
  const label: EmailLabel = { kind: bulk ? 'bulk' : 'transactional', source }
  const message = await parsedMessage(ctx, input, label)
  const settings = await readySettings(ctx, input, label)
  const { to, suppressed } = await unblockedRecipients(ctx, message, options, label)
  if (!to.length) return { sent: [], suppressed, limited: false }
  if (await overDayLimit(ctx, { ...message, to }, label, plugin, options, bulk)) return { sent: [], suppressed, limited: true }
  return sendNow(ctx, settings, { message: { ...message, to }, label, suppressed, options, bulk })
}

/** How the Email screen logs an email: bulk or transactional, and who sent it. */
interface EmailLabel {
  kind: 'bulk' | 'transactional'
  source: string
}

/** One email on its way to the driver: what it sends, how it is logged, and who was skipped already. */
interface Delivery {
  message: z.output<typeof EmailMessage>
  label: EmailLabel
  suppressed: string[]
  options: SendEmailOptions
  bulk: BulkDelivery | undefined
}

/** A module sends email only with the email capability (decision 0011) and core's own with `email.send`; gives the module, if any. */
async function assertMaySend(ctx: ServiceContext, options: SendEmailOptions): Promise<string | null> {
  await requireCapability(ctx, 'email')
  const plugin = moduleOfContext(ctx)
  if (!plugin) assertCan(ctx.actor, 'email.send')
  if (plugin && options.source !== undefined) throw forbidden({ key: 'email.errors.sourceNotAllowed' }, 'A plugin\'s email is its own: leave out the source, SHADE names the plugin')
  // A link mail passes the blocked addresses and the day's limit: SHADE's own sign-in and reset links, never a module's.
  if (plugin && options.link) throw forbidden({ key: 'email.errors.linkNotAllowed' }, 'Link mail is for the sign-in and reset links SHADE sends itself, never for a plugin')
  return plugin
}

/** Logs a refusal before sending as `failed`, with what of the recipients and the subject can be read, and gives the error to throw. */
async function logRefusal(ctx: ServiceContext, input: unknown, label: EmailLabel, error: unknown): Promise<unknown> {
  const raw = (input ?? {}) as { to?: unknown, subject?: unknown }
  await db(ctx).insert(emailLog).values({ kind: label.kind,
    to: Array.isArray(raw.to) ? raw.to.filter((value): value is string => typeof value === 'string').slice(0, 50) : [],
    subject: typeof raw.subject === 'string' ? raw.subject.slice(0, 200) : '',
    source: label.source,
    status: 'failed',
    error: reasonOf(error)
  })
  return error
}

/** The message as `EmailMessage` reads it; an invalid one is logged and thrown. */
async function parsedMessage(ctx: ServiceContext, input: unknown, label: EmailLabel): Promise<z.output<typeof EmailMessage>> {
  try {
    return parseInput(EmailMessage, input)
  } catch (error) {
    throw await logRefusal(ctx, input, label, error)
  }
}

/** The stored settings, CONFLICT (logged) while email is not set up: no settings, or no mail port and a driver not ready. */
async function readySettings(ctx: ServiceContext, input: unknown, label: EmailLabel): Promise<EmailSettings> {
  const { settings, secrets } = await stored(db(ctx))
  if (!settings || (!mailPort(ctx) && !isConfigured(settings, secrets))) throw await logRefusal(ctx, input, label, conflict({ key: 'email.errors.notSetUp' }, 'Email is not set up'))
  return settings
}

/** Blocked addresses are skipped (logged as `suppressed`), but never for a link someone just asked for (decision 0013 point 22.3). */
async function unblockedRecipients(ctx: ServiceContext, message: z.output<typeof EmailMessage>, options: SendEmailOptions, label: EmailLabel): Promise<{ to: string[], suppressed: string[] }> {
  const blocked = options.link ? new Set<string>() : await suppressedAmong(ctx, message.to)
  const suppressed = message.to.filter(address => blocked.has(address.toLowerCase()))
  if (suppressed.length) {
    await db(ctx).insert(emailLog).values({ kind: label.kind, to: suppressed, subject: message.subject, source: label.source, status: 'suppressed', error: `Blocked: ${suppressed.join(', ')}`.slice(0, 500) })
  }
  return { to: message.to.filter(address => !blocked.has(address.toLowerCase())), suppressed }
}

/**
 * The day's limit (decision 0004 point 15): over it, logged as `limited` and not sent. SHADE's own account and security
 * mail (a link, an alert, an invitation) always goes, and bulk mail has its own count.
 */
async function overDayLimit(ctx: ServiceContext, message: z.output<typeof EmailMessage>, label: EmailLabel, plugin: string | null, options: SendEmailOptions, bulk: BulkDelivery | undefined): Promise<boolean> {
  if (bulk || options.link || (!plugin && LIMIT_EXEMPT.has(label.source)) || await hasRoom(ctx, 'emails-per-day')) return false
  await db(ctx).insert(emailLog).values({ kind: label.kind, to: message.to, subject: message.subject, source: label.source, status: 'limited', error: 'Over the instance\'s emails-per-day limit' })
  return true
}

/** Hands the message to the driver, from the configured sender, and logs what came of it. */
async function sendNow(ctx: ServiceContext, settings: EmailSettings, delivery: Delivery): Promise<SendEmailResult> {
  const { message, bulk } = delivery
  let sent: SentEmail
  try {
    sent = (await (await driverFor(ctx, settings)).send({ ...message, ...(bulk ? { headers: bulk.headers } : {}), from: { name: settings.fromName, address: settings.fromAddress } })) ?? {}
  } catch (error) {
    return error instanceof EmailRejectedError ? bounced(ctx, error, delivery) : failedDelivery(ctx, error, delivery)
  }
  return recordSent(ctx, sent, delivery)
}

/** A mail server's permanent refusal: hard bounces, never tried again, and blocked; the test email (`retry: false`) throws it. */
async function bounced(ctx: ServiceContext, error: EmailRejectedError, { message, label, suppressed, options }: Delivery): Promise<SendEmailResult> {
  for (const address of error.addresses) await recordSuppression(db(ctx), { kind: 'hard', address, source: 'smtp', code: error.code })
  await db(ctx).insert(emailLog).values({ kind: label.kind, to: message.to, subject: message.subject, source: label.source, status: 'bounced', error: reasonOf(error) })
  if (options.retry === false) throw error
  return { sent: message.to.filter(address => !error.addresses.includes(address.toLowerCase())), suppressed: [...suppressed, ...error.addresses], limited: false }
}

/**
 * A delivery failure: logged as `retrying` and queued to be tried again, unless it is the test email (`retry: false`,
 * thrown) or carries a link (logged as `failed`, never kept).
 */
async function failedDelivery(ctx: ServiceContext, error: unknown, { message, label, suppressed, options, bulk }: Delivery): Promise<SendEmailResult> {
  const retry = options.retry !== false && !options.link
  const [entry] = await db(ctx).insert(emailLog).values({ kind: label.kind,
    to: message.to,
    subject: message.subject,
    source: label.source,
    status: retry ? 'retrying' : 'failed',
    error: reasonOf(error)
  }).returning({ id: emailLog.id })
  if (retry) {
    await enqueue(db(ctx), emailQueue, { logId: entry!.id, message, ...(bulk ? { bulk } : {}) })
    await afterCommit(ctx, () => announceJobs(ctx))
  }
  if (options.retry === false) throw error
  if (!retry) {
    log.warn(`${label.source} email with a link could not be sent; it is not kept: ${reasonOf(error)}`)
    return { sent: [], suppressed, limited: false }
  }
  log.warn(`${label.source} email could not be sent, will try again: ${reasonOf(error)}`)
  return { sent: [], suppressed, limited: false }
}

/** Logs the email as sent; recipients the server refused at once while the others got it are hard bounces. A link mail lifts its addresses' bounces. */
async function recordSent(ctx: ServiceContext, sent: SentEmail, { message, label, suppressed, options }: Delivery): Promise<SendEmailResult> {
  await db(ctx).insert(emailLog).values({ kind: label.kind, to: message.to, subject: message.subject, source: label.source, status: 'sent', error: null, providerMessageId: sent.messageId ?? null })
  const rejected = sent.rejected ?? []
  for (const address of rejected) await recordSuppression(db(ctx), { kind: 'hard', address, source: 'smtp' })
  if (options.link) await liftAfterLinkDelivery(db(ctx), message.to.filter(address => !rejected.includes(address.toLowerCase())))
  return { sent: message.to.filter(address => !rejected.includes(address.toLowerCase())), suppressed: [...suppressed, ...rejected], limited: false }
}

/** What marks a delivery as bulk mail (decision 0013 point 24): its list, and the headers core adds (`List-Unsubscribe`). Never set by a module. */
export interface BulkDelivery {
  plugin: string
  list: string
  headers: Record<string, string>
}

/**
 * Sends one plain-text transactional email: see `deliverEmail`. The only door for modules; bulk mail has its own
 * (`sendBulkEmail`), so a module cannot add headers or call a message bulk by itself.
 */
export function sendEmail(ctx: ServiceContext, input: z.input<typeof EmailMessage>, options: SendEmailOptions = {}): Promise<SendEmailResult> {
  return deliverEmail(ctx, input, options)
}

/**
 * The emails tried again (decision 0007 point 8; known issue 3.8): a job per email that failed to go out, with its message, on
 * the worker, as the system. Five more tries after the first send (the job's first try and its 4 retries), waiting 1
 * minute and doubling (to an hour); each counts on its log entry, and past the last one the entry is `failed`. The message lives only in the job, cleared once it is finished.
 * An entry no longer `retrying` (erased with its person, decision 0017) is not sent. Each try skips the addresses blocked
 * meanwhile; with nobody left the entry is `suppressed`.
 */
export const emailQueue = defineQueue<{ logId: string, message: z.output<typeof EmailMessage>, bulk?: BulkDelivery }>({
  name: 'email.send',
  concurrency: 2,
  retries: 4,
  backoffMs: 60_000,
  timeoutMs: 30_000,
  handle: async (ctx, { logId, message, bulk }, { attempt }) => {
    const [entry] = await db(ctx).select({ status: emailLog.status }).from(emailLog).where(eq(emailLog.id, logId))
    if (entry?.status !== 'retrying') return
    try {
      const { settings, secrets } = await stored(db(ctx))
      if (!settings || (!mailPort(ctx) && !isConfigured(settings, secrets))) throw new Error('Email is not set up')
      // An address blocked while the email waited is skipped now too (decision 0013 point 22.3; link mail is never queued).
      const blocked = await suppressedAmong(ctx, message.to)
      // Bulk mail also waits for no one who left the list meanwhile (decision 0013 point 24).
      if (bulk && !(await confirmedAmong(db(ctx), bulk, message.to)).length) for (const address of message.to) blocked.add(address.toLowerCase())
      // Nor anyone erased since with an objection kept (`objections.ts`).
      if (bulk) for (const address of await objectedAmong(ctx, message.to)) blocked.add(address)
      const to = message.to.filter(address => !blocked.has(address.toLowerCase()))
      if (!to.length) {
        await settleDelivery(db(ctx), emailLog, eq(emailLog.id, logId), { status: 'suppressed', error: `Blocked: ${message.to.join(', ')}`.slice(0, 500), attempts: attempt + 1 }, { status: 'retrying' })
        return
      }
      const sent = (await (await driverFor(ctx, settings)).send({ ...message, to, ...(bulk ? { headers: bulk.headers } : {}), from: { name: settings.fromName, address: settings.fromAddress } })) ?? {}
      for (const address of sent.rejected ?? []) await recordSuppression(db(ctx), { kind: 'hard', address, source: 'smtp' })
      if (sent.messageId) await db(ctx).update(emailLog).set({ providerMessageId: sent.messageId }).where(eq(emailLog.id, logId))
    } catch (error) {
      if (error instanceof EmailRejectedError) {
        // Hard bounces (decision 0013 point 22): blocked, and not tried again.
        for (const address of error.addresses) await recordSuppression(db(ctx), { kind: 'hard', address, source: 'smtp', code: error.code })
        await settleDelivery(db(ctx), emailLog, eq(emailLog.id, logId), { status: 'bounced', error: reasonOf(error), attempts: attempt + 1 }, { status: 'retrying' })
        return
      }
      // The provider's breaker is open (decision 0018 point 13.8): nothing was sent and the try is not counted; the queue waits.
      if (openBreakerIn(error)) throw error
      await settleDelivery(db(ctx), emailLog, eq(emailLog.id, logId), { attempts: attempt + 1, error: reasonOf(error) }, { status: 'retrying' })
      throw error
    }
    // An email that went out is sent, also when a slower try gave the entry up meanwhile: what happened wins. Never over
    // an entry already sent (a try that finishes twice).
    await settleDelivery(db(ctx), emailLog, eq(emailLog.id, logId), { status: 'sent', error: null, attempts: attempt + 1 }, { status: ['retrying', 'failed'] })
  },
  giveUp: async (ctx, { logId }, error) => {
    await settleDelivery(db(ctx), emailLog, eq(emailLog.id, logId), { status: 'failed', error: reasonOf(error) }, { status: 'retrying' })
  }
})

/**
 * Sends a test email to check the settings. Permission: `settings.update`. A failure to send comes back as a plain
 * "could not connect to the mail server" (CONFLICT); what the server or the connection said is logged and kept in the
 * email log, never sent to the browser (security review S7).
 */
export async function sendTestEmail(ctx: ServiceContext, input: z.input<typeof SendTestEmailInput>): Promise<{ ok: true }> {
  assertCan(ctx.actor, 'settings.update')
  const { to } = parseInput(SendTestEmailInput, input)
  // In the admin language of whoever sends it (English when they chose none), from core's locale files.
  const language = (ctx.actor ? await editorLanguages().byId(db(ctx), ctx.actor.id) : null) ?? 'en'
  const words = messagesFrom(coreCatalogue(), language, 'en', 'SHADE')
  await sendSettingsTest(ctx, to, { subject: words.t('testEmail.subject'), text: words.t('testEmail.body') })
  return { ok: true }
}

/**
 * Sends a test (`source: 'test'`, never retried): a failure to send comes back as a plain "could not connect to the mail
 * server" (CONFLICT), the reason only in the log; an address that is blocked is refused (CONFLICT). Permission
 * `settings.update`: the test email, and a test of an email's wording (`templates.ts`).
 */
export async function sendSettingsTest(ctx: ServiceContext, to: string, message: { subject: string, text: string }): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  try {
    const result = await sendEmail(systemContext(ctx, 'test', ctx.via), { to: [to], ...message }, { source: 'test', retry: false })
    if (result.suppressed.length) throw conflict({ key: 'email.errors.testBlocked' }, 'That address is blocked: unblock it under Blocked addresses to send to it')
  } catch (error) {
    if (error instanceof Error && error.name !== 'ShadeError') {
      log.warn(`test email could not be sent: ${reasonOf(error)}`)
      throw conflict({ key: 'email.errors.mailServerUnreachable' }, 'Could not connect to the mail server')
    }
    throw error
  }
}

/** The email log, newest first: who got what. Permission: `private.read`. */
export async function listEmailLog(ctx: ServiceContext, query: z.input<typeof EmailLogQuery>): Promise<Paginated<EmailLogEntry>> {
  assertCan(ctx.actor, 'private.read')
  const parsed = parseInput(EmailLogQuery, query)
  const { limit, offset } = pageOf(parsed)
  const where = parsed.status ? eq(emailLog.status, parsed.status) : undefined
  const [rows, [total]] = await Promise.all([
    db(ctx).select().from(emailLog).where(where).orderBy(desc(emailLog.createdAt)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(emailLog).where(where)
  ])
  return {
    items: rows.map(row => ({
      id: row.id,
      to: row.to,
      subject: row.subject,
      source: row.source,
      status: row.status as EmailLogEntry['status'],
      error: row.error,
      attempts: row.attempts,
      createdAt: toIso(row.createdAt)
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}
