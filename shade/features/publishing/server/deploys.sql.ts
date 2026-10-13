import { BuildStatus, DeployStatus } from '../../settings/shared/settings'
import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, enumValues, id } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

export const deployStatusEnum = pgEnum('deploy_status', enumValues(DeployStatus))

/** Deploy webhook log: one row per webhook call (a debounced burst of requests). */
export const deploys = pgTable('deploys', {
  id: id(),
  status: deployStatusEnum('status').notNull().default('pending'),
  reasons: jsonb('reasons').$type<string[]>().notNull(),
  responseStatus: integer('response_status'),
  error: text('error'),
  requestedById: uuid('requested_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /** The builder's report of the build that took this deploy (null: not reported, or a builder that never does). */
  buildStatus: text('build_status', { enum: enumValues(BuildStatus) }),
  buildError: text('build_error'),
  builtAt: timestamp('built_at', { withTimezone: true })
}, t => [
  index('deploys_created_at_idx').on(t.createdAt)
])
