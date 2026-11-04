import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data'
import { registerCoreSchedule } from '../../../kernel/schedules/registry'
import { and, eq, getTableName, inArray, lte, sql } from 'drizzle-orm'
import * as z from 'zod'
import { systemActor } from '../../../kernel/actor'
import { asPlugin, type ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { forbidden, parseInput, validation } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { requireCapability, requirePluginCapability } from '../../../kernel/plugins/capabilities'
import { isPluginOn } from '../../../kernel/plugins/switch'
import { EmailMessage, EmailSubject, sendEmail } from '../../email/server'
import { notifications } from './notify.sql'
import './kept-data'

/*
 * Notify (decision 0010 point 25): one way for a plugin to tell a person something, through channels; email is the
 * only one so far (SMTP or Brevo, the email service's). A message goes at once, or at a set time (`at`): then it is
 * kept in Postgres under the plugin's own key, can be moved (the same key again) or called off (`cancelNotification`),
 * and the worker sends it when it is due (`NOTIFY_SCHEDULE`). The appointments plugin's booking reminders are the first
 * (Dimitri, 31 October 2026).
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
 * The context a channel sends in: core's own (no plugin), as the system (decision 0027), with the database, the vault
 * for the email service's secrets and the test driver. The notify capability covers its channels, so the plugin needs
 * no `email` of its own.
 */
const channelContext = (ctx: ServiceContext): ServiceContext => ({
  db: ctx.db,
  actor: systemActor('notify'),
  via: ctx.via,
  hooks: ctx.hooks,
  ...(ctx.vault ? { vault: ctx.vault } : {}),
  ...(ctx.mail ? { mail: ctx.mail } : {})
}) as ServiceContext

/** The plugin whose context this is, with the `notify` capability. */
async function checked(ctx: ServiceContext): Promise<string> {
  return (await requirePluginCapability(ctx, 'notify', () => forbidden('Notifications are a plugin\'s own: use the context SHADE gave the plugin\'s code'))).plugin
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
  if (message.attachments?.length) throw validation('Attachments go only with a notification sent at once', [{ path: 'attachments', message: 'Not with a later time' }])
  const key = parseInput(NotificationKey, options.key)
  const values = { recipient: message.to.email, subject: message.subject, body: message.text, replyTo: message.replyTo ?? null, sendAt: options.at, status: 'scheduled' as const, sentAt: null, error: null }
  await ctx.db.insert(notifications).values({ plugin, key, channel: 'email', ...values })
    .onConflictDoUpdate({ target: [notifications.plugin, notifications.key], set: values })
}

/** Calls off a planned notification by its key; whether one was waiting. One already sent stays sent. */
export async function cancelNotification(ctx: ServiceContext, key: string): Promise<boolean> {
  const plugin = await checked(ctx)
  const name = parseInput(NotificationKey, key)
  const cancelled = await ctx.db.update(notifications).set({ status: 'cancelled' })
    .where(and(eq(notifications.plugin, plugin), eq(notifications.key, name), eq(notifications.status, 'scheduled'))).returning({ id: notifications.id })
  return cancelled.length > 0
}

/**
 * Sends the notifications that are due, at most `BATCH`. Each is claimed first (`scheduled` → `sent`, skipping rows
 * another worker holds), so two workers never send one twice; then sent through its channel. One whose plugin is off or
 * lost the capability is `skipped`; one the channel refuses is `failed` with the reason (email that fails to arrive is
 * the email service's to try again). Needs `settings.update` (the system runs it). Returns the counts.
 */
export async function sendDueNotifications(ctx: ServiceContext, now = new Date()): Promise<{ sent: number, skipped: number, failed: number }> {
  assertCan(ctx.actor, 'settings.update')
  const due = await ctx.db.transaction(async tx => tx.update(notifications).set({ status: 'sent', sentAt: now })
    .where(inArray(notifications.id, sql`(select ${notifications.id} from ${notifications} where ${notifications.status} = 'scheduled' and ${notifications.sendAt} <= ${now.toISOString()} order by ${notifications.sendAt} limit ${BATCH} for update skip locked)`))
    .returning())
  const result = { sent: 0, skipped: 0, failed: 0 }
  for (const row of due) {
    const pluginCtx = asPlugin(ctx, row.plugin)
    try {
      if (!isPluginOn(row.plugin)) throw new Skipped('The plugin is off')
      await requireCapability(pluginCtx, 'notify').catch(() => {
        throw new Skipped('The plugin no longer has the notify capability')
      })
      // The email service: core's own send, as the plugin's message (the notify capability covers its channel).
      await sendEmail(channelContext(ctx), { to: [row.recipient], subject: row.subject, text: row.body, ...(row.replyTo ? { replyTo: row.replyTo } : {}) }, { source: row.plugin })
      result.sent++
    } catch (error) {
      const skipped = error instanceof Skipped
      await ctx.db.update(notifications).set({ status: skipped ? 'skipped' : 'failed', error: error instanceof Error ? error.message.slice(0, 500) : 'Failed' }).where(eq(notifications.id, row.id))
      result[skipped ? 'skipped' : 'failed']++
    }
  }
  return result
}

class Skipped extends Error {}

/** Every minute on the worker container role, with core's other schedules. */
export const NOTIFY_SCHEDULE = {
  name: 'notify.send',
  intervalMs: 60 * 1000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await sendDueNotifications(ctx)
  }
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

// The worker runs it with core's other schedules (`coreSchedules`).
registerCoreSchedule(NOTIFY_SCHEDULE)

// A plugin's notifications, planned ones too, backed up and forgotten when it is uninstalled, so nothing more is sent
// for it (review foundation 1).
registerPluginOwnedData({
  key: 'notifications',
  backup: async (db, plugin) => ({ [getTableName(notifications)]: await db.select().from(notifications).where(eq(notifications.plugin, plugin)) }),
  forget: async (tx, plugin) => ({ notifications: await forgetNotifications(tx, plugin) })
})
