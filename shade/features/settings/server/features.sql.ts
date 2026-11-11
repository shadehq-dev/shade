import { boolean, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'

/**
 * Whether each optional core feature is on (decision 0032, point 5). A feature without a row is on. A row with
 * `enabled = false` switches the feature off for the instance: its routes, screens, schedules and queues stop, its tables
 * and rows stay.
 */
export const featureSwitches = pgTable('feature_switches', {
  /** The feature's folder name (`forms`). */
  name: text('name').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
