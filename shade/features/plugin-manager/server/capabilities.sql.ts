import { sql } from 'drizzle-orm'
import { check, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { teamMembers } from '../../team/server/index.ts'

/**
 * Each plugin's capabilities on this instance (decision 0008): active, or skipped with the reason, and what was agreed
 * to. Scaffold (plugin platform, Phase 3): nothing reads or writes it yet.
 */
export const pluginCapabilities = pgTable('plugin_capabilities', {
  plugin: text('plugin').notNull(),
  /** A capability's name (`CAPABILITY_NAMES`). */
  capability: text('capability').notNull(),
  /** `active` or `skipped`. */
  state: text('state').notNull(),
  /** Why it is skipped: `admin`, `trust`, `unavailable` or `invalid`; null when active. */
  reason: text('reason'),
  /** The parameters agreed to (the resolved entry's `params`). */
  params: jsonb('params').$type<Record<string, unknown>>().notNull().default({}),
  agreedBy: uuid('agreed_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  agreedAt: timestamp('agreed_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.plugin, t.capability] }),
  check('plugin_capabilities_state_check', sql`${t.state} in ('active', 'skipped')`),
  check('plugin_capabilities_reason_check', sql`${t.reason} is null or ${t.reason} in ('admin', 'trust', 'unavailable', 'invalid')`)
])
