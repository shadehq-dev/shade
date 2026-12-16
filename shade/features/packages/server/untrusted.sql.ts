import { boolean, jsonb, pgTable, smallint, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../modules/team/team/server/index.ts'
import type { SandboxPackageFile } from '../shared/untrusted.ts'

/**
 * Untrusted modules (decision 0011): sandbox packages an admin installed, run in the sandbox. Their switch and
 * settings are rows of `modules` like a trusted module's, and their kv is every module's (`module_kv`, features/kv). The
 * tables were `uploaded_plugins` and `plugin_uploads` until naming pull request 5 (decision 0003, point 18).
 */
export const untrustedModules = pgTable('untrusted_modules', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The sandbox package without its code: what it asked for, and what the admin consented to. */
  manifest: jsonb('manifest').$type<Omit<SandboxPackageFile, 'code'>>().notNull(),
  code: text('code').notNull(),
  installedBy: uuid('installed_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  /** The trusted key its file was signed with when it was installed (decision 0011); null when unsigned. */
  signedBy: text('signed_by'),
  /** Why the sandbox's watchdog stopped it and switched it off (decision 0011); cleared when it is switched on. */
  stoppedReason: text('stopped_reason'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/** One row: whether untrusted modules are allowed at all (off by default, decision 0011). */
export const untrustedModuleSettings = pgTable('untrusted_module_settings', {
  id: smallint('id').primaryKey().default(1),
  allowed: boolean('allowed').notNull().default(false),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
