import { boolean, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'
import type { ModuleProblem } from '../shared/module-switches.ts'

/**
 * Whether each switchable core module is on (decision 0003, point 20.5). A module without a row is on. A row with
 * `enabled = false` switches the module off for the instance: its routes, screens, schedules and queues stop, its tables
 * and rows stay. The row also holds whether SHADE paused the module after repeated failures (point 6): `paused_at` is
 * set while it is paused, with why; an admin resumes it, which clears both and keeps when.
 */
export const moduleSwitches = pgTable('module_switches', {
  /** The module's name (`webhooks`). */
  name: text('name').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  /** When SHADE paused the module (the worker's health round); null while it is not paused. */
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  /** What the health round measured when it paused it. Set with `paused_at`, null with it. */
  pausedReason: jsonb('paused_reason').$type<ModuleProblem[]>(),
  /** When an admin last resumed it: what happened before does not count against it again (health counts from here). */
  resumedAt: timestamp('resumed_at', { withTimezone: true }),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
