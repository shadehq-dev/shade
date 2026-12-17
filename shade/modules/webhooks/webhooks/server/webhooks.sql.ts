import { sql } from 'drizzle-orm'
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { markSecret } from '../../../../kernel/db/columns.ts'

/**
 * The addresses an admin sends events to (decision 0013 point 16; the Webhooks screen), each
 * with the events it takes and its signing secret, sealed with the vault (`whsec_…`, shown once when it is made).
 */
export const webhookEndpoints = pgTable('webhook_endpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  url: text('url').notNull(),
  /** Full event names (`commerce.order.paid`, `entries.entry.published`). */
  events: jsonb('events').$type<string[]>().notNull(),
  /**
   * Whether it may take events that go to webhooks only when asked (`externalOptIn`: an entry's saved drafts,
   * `entries.entry.saved`), which an admin ticks on the Webhooks screen (decision 0014).
   */
  sendDrafts: boolean('send_drafts').notNull().default(false),
  description: text('description'),
  secretSealed: text('secret_sealed').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  /** Who made it (a team member's id; no foreign key, as the audit log keeps it). */
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})
markSecret(webhookEndpoints, ['secretSealed'])

/**
 * The delivery log: one event sent to one address, its tries and how the last went. Its id is the message's
 * `webhook-id`, the same on every try, so a receiver takes it once. Goes with its address; purged after its retention
 * period (`webhook-deliveries`), and found and erased with a person whose address it carries (decision 0017).
 */
export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  endpointId: uuid('endpoint_id').notNull().references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
  /** The event's source: a module, or a core feature (`entries`). */
  module: text('module').notNull(),
  /** The full event name. */
  event: text('event').notNull(),
  /** What the module sent, as the message's `data`. */
  payload: jsonb('payload').notNull(),
  /** `queued`, `sending`, `delivered` or `failed`. */
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(0),
  responseStatus: integer('response_status'),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  /** The event it sends (decision 0014): one delivery per address and event, however often the event is delivered. */
  eventId: uuid('event_id')
}, t => [
  index('webhook_deliveries_endpoint_idx').on(t.endpointId, t.createdAt),
  index('webhook_deliveries_module_status_idx').on(t.module, t.status),
  uniqueIndex('webhook_deliveries_endpoint_event_idx').on(t.endpointId, t.eventId).where(sql`${t.eventId} is not null`)
])
