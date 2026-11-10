import { boolean, jsonb, pgTable, smallint, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'
import type { SandboxPackageFile } from '../shared/untrusted.ts'

/**
 * Untrusted plugins (decision 0007): sandbox packages an admin installed, run in the sandbox. Their switch and
 * settings are rows of `plugins` like a trusted plugin's, and their kv is every plugin's (`plugin_kv`, features/kv). The
 * tables were `uploaded_plugins` and `plugin_uploads` until naming pull request 5 (decision 0004, point 18).
 */
export const untrustedPlugins = pgTable('untrusted_plugins', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The sandbox package without its code: what it asked for, and what the admin consented to. */
  manifest: jsonb('manifest').$type<Omit<SandboxPackageFile, 'code'>>().notNull(),
  code: text('code').notNull(),
  installedBy: uuid('installed_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  /** The trusted key its file was signed with when it was installed (decision 0007); null when unsigned. */
  signedBy: text('signed_by'),
  /** Why the sandbox's watchdog stopped it and switched it off (decision 0007); cleared when it is switched on. */
  stoppedReason: text('stopped_reason'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/** One row: whether untrusted plugins are allowed at all (off by default, decision 0007). */
export const untrustedPluginSettings = pgTable('untrusted_plugin_settings', {
  id: smallint('id').primaryKey().default(1),
  allowed: boolean('allowed').notNull().default(false),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
