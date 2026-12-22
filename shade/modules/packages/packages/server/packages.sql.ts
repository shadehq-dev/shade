import { customType, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../../kernel/db/columns.ts'
import { teamMembers } from '../../../team/team/server/index.ts'
import { moduleApprovals } from './approvals.sql.ts'

/** A file's bytes as a Buffer (Postgres BYTEA). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea'
})

/**
 * The bytes of every file of every server package, keyed by their SHA-256 (hex). A file identical across packages
 * and versions is stored once: the manifest in `module_packages` names the hash, this table holds the bytes.
 * Content-addressable, so an update stores only what changed and two modules sharing a file share its row.
 * (Named `module_package_files`, not `module_files`: the files module keeps its own `module_files` for module data.)
 */
export const modulePackageFiles = pgTable('module_package_files', {
  /** The SHA-256 of the content, as 64 lowercase hex characters. */
  hash: text('hash').primaryKey(),
  content: bytea('content').notNull(),
  /** The content's size in bytes (the manifest names it too; kept here for queries without reading the bytes). */
  size: integer('size').notNull(),
  createdAt: createdAt()
})

/**
 * Server packages of trusted modules (decision 0011): signed by a trusted key or approved by an admin (point 6), loaded
 * by the API at start.
 * `package` is the manifest as it was signed, signature included (format 3: files by content hash, their bytes in
 * `module_package_files`), so every start checks it again (a key taken out of SHADE_TRUSTED_MODULE_KEYS stops its packages
 * from loading). Their switch and settings are rows of `modules`.
 */
export const modulePackages = pgTable('module_packages', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The package manifest (ModulePackageFile, format 3), as signed. File bytes are in `module_package_files`. */
  package: jsonb('package').$type<Record<string, unknown>>().notNull(),
  /** The trusted key it was signed with; null for an approved package. */
  signedBy: text('signed_by'),
  /**
   * The signer it was installed under (decision 0019 point 6.1): "official" for a release key of the image, the
   * operator key's name, or "approved". Kept as installed, so the screens' label stays true after a key is added or
   * removed; null on rows from before the column.
   */
  signer: text('signer'),
  /**
   * The approval it was installed with (decision 0011 point 6), or null for a signed package. Only approving replaces
   * an approved package's row, so the approved version keeps running until a new one is approved; its trust is still
   * worked out again at every start (`trustOf`, against `module_approvals`).
   */
  approvalId: uuid('approval_id').references(() => moduleApprovals.id, { onDelete: 'set null' }),
  installedBy: uuid('installed_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/**
 * Server packages made for a later SHADE version, uploaded ahead of SHADE's update (decision 0004 point 6, batch UP2):
 * one per module, signed by a trusted key, consented to against the installed version. Every start reads a staged
 * package that fits the running SHADE in place of the installed one, and the container that migrates switches it in
 * (`switchInStagedPackages`), so the module is never off between the two.
 */
export const moduleStagedPackages = pgTable('module_staged_packages', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The package manifest (ModulePackageFile, format 3), as signed. */
  package: jsonb('package').$type<Record<string, unknown>>().notNull(),
  signedBy: text('signed_by').notNull(),
  /** What the admin agreed to (`PackageConsentInput`): its capabilities' states are recorded from it when it switches in. */
  accepted: jsonb('accepted').$type<Record<string, unknown>>().notNull(),
  stagedBy: uuid('staged_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt()
})

/**
 * The version an update or a switch replaced, one per module (decision 0004 point 6, batch UP2), with the capability
 * states it had: an admin may switch back to it while its data still fits (`switchToKeptPackage`).
 */
export const modulePreviousPackages = pgTable('module_previous_packages', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The package manifest (ModulePackageFile, format 3), as signed or approved. */
  package: jsonb('package').$type<Record<string, unknown>>().notNull(),
  signedBy: text('signed_by'),
  approvalId: uuid('approval_id').references(() => moduleApprovals.id, { onDelete: 'set null' }),
  installedBy: uuid('installed_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  /** Its rows of `module_capabilities` when it was replaced, restored when switched back to. */
  capabilities: jsonb('capabilities').$type<KeptCapabilityState[]>().notNull(),
  /** When it stopped being the installed version. */
  replacedAt: timestamp('replaced_at', { withTimezone: true }).notNull().defaultNow()
})

/** A row of `module_capabilities` as a kept version holds it. */
export interface KeptCapabilityState {
  capability: string
  state: string
  reason: string | null
  params: Record<string, unknown>
  agreedBy: string | null
  agreedAt: string
}

/**
 * Restarts an admin asked for (decision 0011: installed, updated and removed packages take effect after a restart).
 * Every API process that started before the latest request stops gracefully, and the platform starts it again.
 */
export const instanceRestarts = pgTable('instance_restarts', {
  id: id(),
  requestedBy: uuid('requested_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow()
})
