import { boolean, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'
import type { FeatureProblem } from '../shared/features.ts'

/**
 * Whether each optional core feature is on (decision 0003, point 20.5). A feature without a row is on. A row with
 * `enabled = false` switches the feature off for the instance: its routes, screens, schedules and queues stop, its tables
 * and rows stay. The row also holds whether SHADE paused the feature after repeated failures (point 6): `paused_at` is
 * set while it is paused, with why; an admin resumes it, which clears both and keeps when.
 */
export const featureSwitches = pgTable('feature_switches', {
  /** The feature's folder name (`webhooks`). */
  name: text('name').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  /** When SHADE paused the feature (the worker's health round); null while it is not paused. */
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  /** What the health round measured when it paused it. Set with `paused_at`, null with it. */
  pausedReason: jsonb('paused_reason').$type<FeatureProblem[]>(),
  /** When an admin last resumed it: what happened before does not count against it again (health counts from here). */
  resumedAt: timestamp('resumed_at', { withTimezone: true }),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
