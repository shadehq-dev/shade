import { index, integer, jsonb, boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { markSecret } from '../../../../kernel/db/columns.ts'

/**
 * The team's chats an admin sends modules' messages to (decision 0013; the Channels screen): each with its transport,
 * where it sends (`target`, nothing secret: a webhook's address, a Matrix server and room), the kinds it takes and its
 * secret, sealed with the vault (a Slack or Discord address, a Matrix token, a webhook's signing secret).
 */
export const channels = pgTable('channels', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  /** `slack`, `discord`, `matrix` or `webhook`. */
  transport: text('transport').notNull(),
  /** What is not secret: `{ url }` for a webhook, `{ server, room }` for Matrix, `{ host }` for Slack and Discord. */
  target: jsonb('target').$type<Record<string, string>>().notNull(),
  /** Full kind names (`forms.submission`). */
  kinds: jsonb('kinds').$type<string[]>().notNull(),
  secretSealed: text('secret_sealed').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  /** Who made it (a team member's id; no foreign key, as the audit log keeps it). */
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})
markSecret(channels, ['secretSealed'])

/**
 * The delivery log: one message sent to one channel, its tries and how the last went. Its id is the webhook's
 * `webhook-id` and Matrix's transaction id, the same on every try, so a message arrives once. Goes with its channel;
 * purged after its retention period (`channel-deliveries`), and found and erased with a person it names (decision 0017).
 */
export const channelDeliveries = pgTable('channel_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  /** The module that sent it, or `core` for a test message. */
  module: text('module').notNull(),
  /** Its full kind (`forms.submission`), or `test`. */
  kind: text('kind').notNull(),
  /** The message as the module sent it (`ChannelMessage`). */
  message: jsonb('message').notNull(),
  /** `queued`, `sending`, `delivered` or `failed`. */
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(0),
  responseStatus: integer('response_status'),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  index('channel_deliveries_channel_idx').on(t.channelId, t.createdAt),
  index('channel_deliveries_module_status_idx').on(t.module, t.status)
])
