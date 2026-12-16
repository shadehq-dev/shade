import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../modules/team/team/server/index.ts'
import { frontends } from './frontends.sql.ts'

/**
 * The one delivery log of every build hook (decision 0016): one row per call of a frontend's build hook, or of the build
 * hook of a module that keeps a site (the website module's, decision 0012), with what its builder reported back. Its
 * `status` goes `pending` → `sent` / `failed` (`BUILD_HOOK_TRANSITIONS`), settled by the kernel's delivery machine.
 */
export const buildHookDeliveries = pgTable('build_hook_deliveries', {
  id: id(),
  /** The frontend whose build hook was called; null for a module's. The log goes with the frontend. */
  frontendId: uuid('frontend_id').references(() => frontends.id, { onDelete: 'cascade' }),
  /** The module whose build hook was called (`website`); null for a frontend's. */
  module: text('module'),
  /** `pending`, `sent` or `failed`. */
  status: text('status', { enum: ['pending', 'sent', 'failed'] }).notNull().default('pending'),
  /** One call per row: the kernel's delivery machine counts tries. */
  attempts: integer('attempts').notNull().default(1),
  /** The reasons of every request gathered into this call. */
  reasons: jsonb('reasons').$type<string[]>().notNull(),
  responseStatus: integer('response_status'),
  error: text('error'),
  requestedById: uuid('requested_by_id').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /** The builder's report of this build (null: not reported, or a builder that never does). */
  buildStatus: text('build_status', { enum: ['succeeded', 'failed'] }),
  buildError: text('build_error'),
  builtAt: timestamp('built_at', { withTimezone: true })
}, t => [
  check('build_hook_deliveries_one_owner', sql`(${t.frontendId} is null) <> (${t.module} is null)`),
  index('build_hook_deliveries_frontend_idx').on(t.frontendId, t.createdAt),
  index('build_hook_deliveries_module_idx').on(t.module, t.createdAt),
  // The sweep looks for calls in a state, made before a moment.
  index('build_hook_deliveries_status_created_at_idx').on(t.status, t.createdAt)
])
