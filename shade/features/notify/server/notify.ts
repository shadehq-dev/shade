import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { and, eq, getTableName, inArray, like, lt, lte, or } from 'drizzle-orm'
import * as z from 'zod'
import { systemActor } from '../../../kernel/actor.ts'
import { asPlugin, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { forbidden, parseInput, refusedAction, ShadeError, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { requireCapability, requirePluginCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { EmailMessage, EmailSubject, sendEmail } from '../../email/server/index.ts'
import { cancelJob, defineQueue, enqueue } from '../../queue/server/index.ts'
import { notifications } from './notify.sql.ts'
import './kept-data.ts'

/*
 * Notify (decision 0010 point 25): one way for a plugin to tell a person something, through channels; email is the
 * only one so far (SMTP or Brevo, the email service's). A message goes at once, or at a set time (`at`): then it is
 * kept in Postgres under the plugin's own key, can be moved (the same key again) or called off (`cancelNotification`),
 * and a job on the queue sends it when it is due (`notifyQueue`, decision 0003 point 8: the job waits in Postgres with the
 * notification's time and key, no poller). The appointments plugin's booking reminders are the first.
 *
 * - Only from the plugin's own context, with the `notify` capability (`requireCapability`), as kv and files.
 * - Plan a message in the transaction of the change it is about (`withDb(ctx, tx)`): a
 *   booking that rolls back plans nothing, and calling it off with the cancellation is kept exactly when that is.
 * - When it is due, it goes only while the plugin is on and still has the capability; otherwise it is `skipped`.
 */

/** What a notification says, and to whom. */
export const NotificationMessage = z.object({
  to: z.object({ email: z.email().max(254) }),
  subject: EmailSubject,
  text: z.string().min(1).max(100_000),
  replyTo: z.string().trim().pipe(z.email().max(254)).optional(),
  /** Files sent with it (an invoice), as email's; only with a message sent at once, never kept for later. */
  attachments: EmailMessage.shape.attachments
})
export type NotificationMessage = z.input<typeof NotificationMessage>

/** A planned notification's key: 1 to 200 letters, digits and `:._-` (`reminder:<appointment id>`). */
const NotificationKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/, 'A key is 1 to 200 letters, digits and :._-')

/** How many due notifications one run of the worker sends. */
const BATCH = 50

/**
 * The context a channel sends in: core's own (no plugin), as the system (decision 0006 point 14), with the database, the vault
 * for the email service's secrets and the test driver. The notify capability covers its channels, so the plugin needs
 * no `email` of its own.
 */
const channelContext = (ctx: ServiceContext): ServiceContext => ({
  db: ctx.db,
  actor: systemActor('notify'),
  via: ctx.via,
  ...(ctx.vault ? { vault: ctx.vault } : {}),
  ...(ctx.mail ? { mail: ctx.mail } : {})
}) as ServiceContext

/** The plugin whose context this is, with the `notify` capability. */
async function checked(ctx: ServiceContext): Promise<string> {
  return (await requirePluginCapability(ctx, 'notify', () => forbidden({ key: 'notify.errors.pluginsOwn' }, 'Notifications are a plugin\'s own: use the context SHADE gave the plugin\'s code'))).plugin
}

/**
 * Tells a person something (decision 0010 point 25). Without `at`, or with an `at` that has passed, it goes now. With
 * a later `at` it is kept under `key` (required then) and sent when due; the same key again replaces it (a moved
 * appointment).
 */
export async function notify(ctx: ServiceContext, input: NotificationMessage, options: { key?: string, at?: Date } = {}): Promise<void> {
  const plugin = await checked(ctx)
  const message = parseInput(NotificationMessage, input)
  if (!options.at || options.at.getTime() <= Date.now()) {
    await sendEmail(channelContext(ctx), { to: [message.to.email], subject: message.subject, text: message.text, ...(message.replyTo ? { replyTo: message.replyTo } : {}), ...(message.attachments ? { attachments: message.attachments } : {}) }, { source: plugin })
    return
  }
  // A file is never kept for later: a planned message is text only.
  if (message.attachments?.length) throw validation({ key: 'notify.errors.attachmentsAtOnce' }, 'Attachments go only with a notification sent at once', [{ path: 'attachments', message: 'Not with a later time', key: 'notify.errors.notLater' }])
  const key = parseInput(NotificationKey, options.key)
  const values = { recipient: message.to.email, subject: message.subject, body: message.text, replyTo: message.replyTo ?? null, sendAt: options.at, status: 'scheduled' as const, sentAt: null, error: null }
  const [row] = await ctx.db.insert(notifications).values({ plugin, key, channel: 'email', ...values })
    .onConflictDoUpdate({ target: [notifications.plugin, notifications.key], set: values })
    .returning({ id: notifications.id })
  // Its job waits for the time, under the same key: moving the notification moves the job (decision 0003 point 8).
  await enqueue(ctx.db, notifyQueue, { id: row!.id }, { runAt: options.at, key: jobKey(plugin, key) })
}

/** A notification's job key: the plugin's own key, under the plugin. */
const jobKey = (plugin: string, key: string) => `${plugin}:${key}`

/** Calls off a planned notification by its key; whether one was waiting. One already sent stays sent. */
export async function cancelNotification(ctx: ServiceContext, key: string): Promise<boolean> {
  const plugin = await checked(ctx)
  const name = parseInput(NotificationKey, key)
  const cancelled = await ctx.db.update(notifications).set({ status: 'cancelled' })
    .where(and(eq(notifications.plugin, plugin), eq(notifications.key, name), eq(notifications.status, 'scheduled'))).returning({ id: notifications.id })
  await cancelJob(ctx.db, notifyQueue, jobKey(plugin, name))
  return cancelled.length > 0
}

/**
 * Calls off the plugin's planned notifications under `key`: the one with that key and those under `<key>:` (the
 * admins' copies an untrusted plugin plans, decision 0008 point 12). How many were waiting.
 */
export async function cancelNotificationsUnder(ctx: ServiceContext, key: string): Promise<number> {
  const plugin = await checked(ctx)
  const name = parseInput(NotificationKey, key)
  const cancelled = await ctx.db.update(notifications).set({ status: 'cancelled' })
    .where(and(eq(notifications.plugin, plugin), eq(notifications.status, 'scheduled'), or(eq(notifications.key, name), like(notifications.key, `${name.replace(/[\\%_]/g, '\\$&')}:%`))))
    .returning({ key: notifications.key })
  for (const row of cancelled) await cancelJob(ctx.db, notifyQueue, jobKey(plugin, row.key))
  return cancelled.length
}

/**
 * How long a claimed notification may stay `sending` before a later try takes it over: well past the job's 30-second
 * time, so only a try that was cut off (the worker stopped) is overtaken.
 */
const SENDING_GIVES_UP_MS = 5 * 60_000

/**
 * Sends one planned notification, by id, if it still waits: it is claimed first (`scheduled` → `sending`, `sent_at`
 * the claim time), so it goes once whoever runs it; then sent through its channel, and only then `sent`. One whose
 * plugin is off or lost the capability is `skipped`; one the channel refuses (a ShadeError: not set up, an odd message)
 * is `failed` with the reason (email that fails to arrive is the email service's to try again). Any other failure (the
 * database) puts it back to `scheduled` and throws, so its job tries again; a claim left `sending` by a try that was
 * cut off is taken over after `SENDING_GIVES_UP_MS`. How it went, or null when it no longer waited (sent, called off,
 * deleted with its plugin). Throws when another try is still sending it, so the job tries later.
 */
async function deliver(ctx: ServiceContext, id: string, now: Date): Promise<'sent' | 'skipped' | 'failed' | null> {
  const [row] = await ctx.db.update(notifications).set({ status: 'sending', sentAt: new Date() })
    .where(and(eq(notifications.id, id), or(
      eq(notifications.status, 'scheduled'),
      and(eq(notifications.status, 'sending'), lt(notifications.sentAt, new Date(Date.now() - SENDING_GIVES_UP_MS)))
    ))).returning()
  if (!row) {
    const [current] = await ctx.db.select({ status: notifications.status }).from(notifications).where(eq(notifications.id, id))
    if (current?.status === 'sending') throw new StillSending(`Notification ${id} is still being sent`)
    return null
  }
  const claimed = and(eq(notifications.id, id), eq(notifications.status, 'sending'), eq(notifications.sentAt, row.sentAt!))
  try {
    if (!isPluginOn(row.plugin)) throw new Skipped('The plugin is off')
    // Only the capability's own refusal skips it; a check that fails otherwise (the database) is tried again.
    await requireCapability(asPlugin(ctx, row.plugin), 'notify').catch((error: unknown) => {
      throw refusedAction(error) === 'capability.notify' ? new Skipped('The plugin no longer has the notify capability') : error
    })
    // The email service: core's own send, as the plugin's message (the notify capability covers its channel).
    const result = await sendEmail(channelContext(ctx), { to: [row.recipient], subject: row.subject, text: row.body, ...(row.replyTo ? { replyTo: row.replyTo } : {}) }, { source: row.plugin })
    // A blocked address (decision 0010 point 29): not sent, and said so.
    if (result.suppressed.length) throw new Skipped('suppressed')
    // Over the instance's emails-per-day limit (decision 0002 point 17): not sent, and said so.
    if (result.limited) throw new Skipped('limited')
  } catch (error) {
    const skipped = error instanceof Skipped
    if (!skipped && !(error instanceof ShadeError)) {
      await ctx.db.update(notifications).set({ status: 'scheduled', sentAt: null }).where(claimed)
      throw error
    }
    await ctx.db.update(notifications).set({ status: skipped ? 'skipped' : 'failed', sentAt: null, error: error instanceof Error ? error.message.slice(0, 500) : 'Failed' }).where(claimed)
    return skipped ? 'skipped' : 'failed'
  }
  await ctx.db.update(notifications).set({ status: 'sent', sentAt: now }).where(claimed)
  return 'sent'
}

/**
 * The planned notifications' jobs (decision 0003 point 8): each waits on the queue until its time, then sends its notification
 * (`deliver`), as the system on the worker. A refusal is recorded on the notification, not tried again; a try that
 * fails otherwise (the database), or meets the notification still being sent, is tried again, three times; past them
 * the notification is `failed`.
 */
export const notifyQueue = defineQueue<{ id: string }>({
  name: 'notify.send',
  feature: 'notify',
  concurrency: 2,
  retries: 3,
  backoffMs: 60_000,
  timeoutMs: 30_000,
  handle: async (ctx, { id }) => {
    await deliver(ctx, id, new Date())
  },
  giveUp: async (ctx, { id }, error) => {
    await ctx.db.update(notifications).set({ status: 'failed', sentAt: null, error: error instanceof Error ? error.message.slice(0, 500) : 'Failed' })
      .where(and(eq(notifications.id, id), inArray(notifications.status, ['scheduled', 'sending'])))
  }
})

class Skipped extends Error {}

/** Another try is sending the notification now: a job tries again later, a run of the due ones leaves it to that try. */
class StillSending extends Error {}

/**
 * Sends the notifications that are due by `now`, at most `BATCH`, at once (tests, and plugins' tests through the SDK's
 * testing entry; the worker sends them through their jobs): each goes once (`deliver`), and its job is taken back. One
 * that another run is sending at the same moment is left to it.
 * Needs `settings.update` (the system). Returns the counts.
 */
export async function sendDueNotifications(ctx: ServiceContext, now = new Date()): Promise<{ sent: number, skipped: number, failed: number }> {
  assertCan(ctx.actor, 'settings.update')
  const due = await ctx.db.select({ id: notifications.id, plugin: notifications.plugin, key: notifications.key }).from(notifications)
    .where(and(eq(notifications.status, 'scheduled'), lte(notifications.sendAt, now))).orderBy(notifications.sendAt).limit(BATCH)
  const result = { sent: 0, skipped: 0, failed: 0 }
  for (const row of due) {
    const outcome = await deliver(ctx, row.id, now).catch((error: unknown) => {
      if (error instanceof StillSending) return null
      throw error
    })
    if (!outcome) continue
    result[outcome]++
    await cancelJob(ctx.db, notifyQueue, jobKey(row.plugin, row.key))
  }
  return result
}

/** Deletes every notification of a plugin (uninstalling it); returns how many. */
export async function forgetNotifications(db: DbOrTx, plugin: string): Promise<number> {
  return (await db.delete(notifications).where(eq(notifications.plugin, plugin)).returning({ id: notifications.id })).length
}

/** A plugin's planned notifications not sent yet, by send time (tests, and the plugin's own screens). */
export async function scheduledNotifications(db: DbOrTx, plugin: string, before?: Date): Promise<(typeof notifications.$inferSelect)[]> {
  return db.select().from(notifications)
    .where(and(eq(notifications.plugin, plugin), eq(notifications.status, 'scheduled'), before ? lte(notifications.sendAt, before) : undefined))
    .orderBy(notifications.sendAt)
}

// A plugin's notifications, planned ones too, backed up and forgotten when it is uninstalled, so nothing more is sent
// for it (review foundation 1).
registerPluginOwnedData({
  key: 'notifications',
  backup: async (db, plugin) => ({ [getTableName(notifications)]: await db.select().from(notifications).where(eq(notifications.plugin, plugin)) }),
  forget: async (tx, plugin) => ({ notifications: await forgetNotifications(tx, plugin) })
})
