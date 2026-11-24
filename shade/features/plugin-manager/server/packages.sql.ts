import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'
import { pluginApprovals } from './approvals.sql.ts'

/**
 * Server packages of trusted plugins (decision 0007): signed by a trusted key or approved by an admin (point 6), loaded
 * by the API at start.
 * `package` is the file as it was signed, signature included, so every start checks it again (a key taken out of
 * SHADE_TRUSTED_PLUGIN_KEYS stops its packages from loading). Their switch and settings are rows of `plugins`.
 */
export const pluginPackages = pgTable('plugin_packages', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The whole package file (PluginPackageFile), as signed. */
  package: jsonb('package').$type<Record<string, unknown>>().notNull(),
  /** The trusted key it was signed with; null for an approved package. */
  signedBy: text('signed_by'),
  /**
   * The approval it was installed with (decision 0007 point 6), or null for a signed package. Only approving replaces
   * an approved package's row, so the approved version keeps running until a new one is approved; its trust is still
   * worked out again at every start (`trustOf`, against `plugin_approvals`).
   */
  approvalId: uuid('approval_id').references(() => pluginApprovals.id, { onDelete: 'set null' }),
  installedBy: uuid('installed_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/**
 * Server packages made for a later SHADE version, uploaded ahead of SHADE's update (decision 0002 point 6, batch UP2):
 * one per plugin, signed by a trusted key, consented to against the installed version. Every start reads a staged
 * package that fits the running SHADE in place of the installed one, and the container that migrates switches it in
 * (`switchInStagedPackages`), so the plugin is never off between the two.
 */
export const pluginStagedPackages = pgTable('plugin_staged_packages', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The whole package file (PluginPackageFile), as signed. */
  package: jsonb('package').$type<Record<string, unknown>>().notNull(),
  signedBy: text('signed_by').notNull(),
  /** What the admin agreed to (`PackageConsentInput`): its capabilities' states are recorded from it when it switches in. */
  accepted: jsonb('accepted').$type<Record<string, unknown>>().notNull(),
  stagedBy: uuid('staged_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt()
})

/**
 * The version an update or a switch replaced, one per plugin (decision 0002 point 6, batch UP2), with the capability
 * states it had: an admin may switch back to it while its data still fits (`switchToKeptPackage`).
 */
export const pluginPreviousPackages = pgTable('plugin_previous_packages', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The whole package file (PluginPackageFile), as signed or approved. */
  package: jsonb('package').$type<Record<string, unknown>>().notNull(),
  signedBy: text('signed_by'),
  approvalId: uuid('approval_id').references(() => pluginApprovals.id, { onDelete: 'set null' }),
  installedBy: uuid('installed_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  /** Its rows of `plugin_capabilities` when it was replaced, restored when switched back to. */
  capabilities: jsonb('capabilities').$type<KeptCapabilityState[]>().notNull(),
  /** When it stopped being the installed version. */
  replacedAt: timestamp('replaced_at', { withTimezone: true }).notNull().defaultNow()
})

/** A row of `plugin_capabilities` as a kept version holds it. */
export interface KeptCapabilityState {
  capability: string
  state: string
  reason: string | null
  params: Record<string, unknown>
  agreedBy: string | null
  agreedAt: string
}

/**
 * Restarts an admin asked for (decision 0007: installed, updated and removed packages take effect after a restart).
 * Every API process that started before the latest request stops gracefully, and the platform starts it again.
 */
export const instanceRestarts = pgTable('instance_restarts', {
  id: id(),
  requestedBy: uuid('requested_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow()
})
