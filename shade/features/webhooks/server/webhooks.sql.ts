import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * The addresses an admin sends events to (decision 0010 point 20; the Webhooks screen, Dimitri, 31 October 2026), each
 * with the events it takes and its signing secret, sealed with the vault (`whsec_…`, shown once when it is made).
 */
export const webhookEndpoints = pgTable('webhook_endpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  url: text('url').notNull(),
  /** Full event names, `<plugin>.<event>`. */
  events: jsonb('events').$type<string[]>().notNull(),
  description: text('description'),
  secretSealed: text('secret_sealed').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  /** Who made it (a team member's id; no foreign key, as the audit log keeps it). */
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/**
 * The delivery log: one event sent to one address, its tries and how the last went. Its id is the message's
 * `webhook-id`, the same on every try, so a receiver takes it once. Goes with its address; purged after its retention
 * period (`webhook-deliveries`), and found and erased with a person whose address it carries (decision 0018).
 */
export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  endpointId: uuid('endpoint_id').notNull().references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
  plugin: text('plugin').notNull(),
  /** The full event name, `<plugin>.<event>`. */
  event: text('event').notNull(),
  /** What the plugin sent, as the message's `data`. */
  payload: jsonb('payload').notNull(),
  /** `queued`, `sending`, `delivered` or `failed`. */
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(0),
  responseStatus: integer('response_status'),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  index('webhook_deliveries_endpoint_idx').on(t.endpointId, t.createdAt),
  index('webhook_deliveries_plugin_status_idx').on(t.plugin, t.status)
])
