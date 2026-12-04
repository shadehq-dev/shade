import { sql } from 'drizzle-orm'
import { index, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

/** `sending`: claimed by a try, which sets `sent_at` to the claim time and settles it once the notification method answered. */
export const notificationStatusEnum = pgEnum('notification_status', ['scheduled', 'sending', 'sent', 'failed', 'cancelled', 'skipped'])

/**
 * Modules' notifications sent at a set time (decision 0013 point 20: the appointments
 * module's booking reminders first). One row per message a module planned, by its own `key` (`reminder:<id>`), so it
 * can move or call it off; the worker sends it when `send_at` comes, through the notification methods the person chose then (decision 0002 point
 * 9.6), written in `methods`. It holds whom it is for and what it says: found and erased with that person, purged after its period, deleted
 * with the module. Messages sent at once are never kept here (the email log has them).
 */
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  plugin: text('module').notNull(),
  key: text('key').notNull(),
  recipient: text('recipient').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  replyTo: text('reply_to'),
  sendAt: timestamp('send_at', { withTimezone: true }).notNull(),
  status: notificationStatusEnum('status').notNull().default('scheduled'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  /** The notification methods it went through when it was sent (decided then, from the person's choice); empty until then. */
  methods: text('methods').array().notNull().default(sql`'{}'::text[]`),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  unique('notifications_module_key_unique').on(t.plugin, t.key),
  index('notifications_due_idx').on(t.sendAt).where(sql`${t.status} = 'scheduled'`),
  index('notifications_recipient_idx').on(t.recipient)
])
