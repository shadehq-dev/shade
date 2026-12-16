import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../modules/team/team/server/index.ts'
import type { ApprovalChecks } from '../shared/trust.ts'

/**
 * Server packages an admin approved (decision 0011 point 6, `SHADE_PACKAGE_APPROVAL`): trusted for exactly this hash
 * (SHA-256 of the package's canonical JSON) until revoked (`approvals.ts`).
 */
export const moduleApprovals = pgTable('module_approvals', {
  id: id(),
  name: text('name').notNull(),
  version: text('version').notNull(),
  hash: text('hash').notNull(),
  /** The approval checks (`ApprovalChecks`) as the admin saw and acknowledged them. */
  checks: jsonb('checks').$type<ApprovalChecks>().notNull(),
  approvedBy: uuid('approved_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }).notNull().defaultNow(),
  /** Set by a revoke: the package is left out at the next start. */
  revokedAt: timestamp('revoked_at', { withTimezone: true })
}, t => [
  index('module_approvals_name_idx').on(t.name),
  index('module_approvals_hash_idx').on(t.hash)
])

/**
 * A server package waiting for an admin's approval: one per name, a new upload replaces it. Nothing in it runs
 * (`approvals.ts`).
 */
export const modulePackagePending = pgTable('module_package_pending', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The whole package file (`ModulePackageFile`), as uploaded. */
  package: jsonb('package').$type<Record<string, unknown>>().notNull(),
  hash: text('hash').notNull(),
  uploadedBy: uuid('uploaded_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow()
})
