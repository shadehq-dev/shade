/**
 * Applies core's migrations the database lacks, then exits: for a deploy script, CI or Shade Desk that migrates before
 * it starts SHADE, instead of `MIGRATE_ON_START` on the admin container. The modules' migrations still run when SHADE
 * starts, after the modules are read (decision 0004 point 6). The row-level policies are written after core's migrations
 * for core and the installed modules, as the admin's start writes them (`applyModuleRowSecurity`).
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/migrate.mjs`):
 *   migrate
 *
 * It follows the upgrade's order as start-up does (kernel/upgrades/order.ts): the backup before migrations where
 * backups are set up (`SHADE_BACKUP_BEFORE_MIGRATE`; when it fails nothing is applied), core's migrations, then a row
 * of the upgrade history naming them. That row keeps the SHADE and module versions of the row before it: the start that
 * follows records a change of version, and asks for the rebuild an update needs.
 *
 * Exit code: 0 applied or nothing to apply, 1 failed (the backup, a migration, or a database from an earlier history).
 */
import { hostname } from 'node:os'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb, runMigrations, type Database } from '@shadestack/core/db'
import { listUpgrades, pendingMigrations, recordUpgrade, type PendingMigrations } from '@shadestack/core/upgrades'
import { log, SHADE_VERSION } from '@shadestack/core/services'
import { applyModuleRowSecurity, loadModules, type AnyModule } from '@shadestack/core/installed'
import { upgradeBackupFor } from '../bootstrap/backups.ts'
import { loadInstalledAndDevModules } from '../bootstrap/module-loading.ts'
import { checkDatabase } from '../bootstrap/start.ts'
import { loadConfig, type Config } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { consoleContext } from './context.ts'

const USAGE = 'usage: migrate'

export interface MigrateDeps {
  /** Core's migrations the database lacks, in order. */
  pending: () => Promise<PendingMigrations>
  /** The backup before migrations; resolves to its id, or null where none is taken. Throws when it fails. */
  backup: (pending: PendingMigrations) => Promise<string | null>
  /** Applies core's migrations. */
  migrate: () => Promise<void>
  /** Writes the upgrade history's row for the migrations applied. */
  record: (applied: string[], backupId: string | null) => Promise<void>
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runMigrate(argv: string[], deps: MigrateDeps): Promise<number> {
  try {
    parseArgs({ args: argv, options: {}, strict: true, allowPositionals: false })
  } catch (error) {
    deps.err(`${(error as Error).message}\n${USAGE}`)
    return 1
  }
  try {
    const pending = await deps.pending()
    if (!pending.core.length) {
      deps.out('Core\'s migrations are all applied. The plugins\' run when SHADE starts.')
      return 0
    }
    const backupId = await deps.backup(pending)
    await deps.migrate()
    // As at start: the migrations are in, so a history row that could not be written is said, never a failure.
    await deps.record(pending.core, backupId).catch((error: unknown) => {
      deps.err(`Could not record the migrations in the upgrade history: ${error instanceof Error ? error.message : String(error)}`)
    })
    const count = pending.core.length
    deps.out(`Applied ${count} migration${count === 1 ? '' : 's'} of core (${pending.core.join(', ')})${backupId ? `, after backup ${backupId}` : ''}. The plugins' run when SHADE starts.`)
    return 0
  } catch (error) {
    deps.err(error instanceof Error ? error.message : String(error))
    return 1
  }
}

/**
 * The upgrade history's row for core's migrations applied by the console: the versions stay those of the row before
 * (SHADE's own on a new database, with no modules), so only the start that runs the new versions records their change.
 */
export async function recordCoreMigrations(db: Database, applied: string[], backupId: string | null, ranBy: string): Promise<void> {
  const [last] = await listUpgrades(db, { limit: 1 })
  await recordUpgrade(db, {
    shadeVersion: last?.shadeTo ?? SHADE_VERSION,
    plugins: last?.modulesTo ?? {},
    migrations: { core: applied, plugins: {} },
    ranBy,
    backupId
  })
}

/**
 * Core's migrations as the database's owner, then the row-security step for core and the modules `installed` gives, the
 * one the admin's start runs (`applyModuleRowSecurity`): the modules' openings on core's tables and the narrow views
 * they read are written as the start writes them, never dropped until it runs.
 */
export async function migrateAsOwner(owner: Database, migrationsDir: string, installed: () => Promise<readonly AnyModule[]>): Promise<void> {
  await runMigrations(owner, migrationsDir)
  await applyModuleRowSecurity(owner, await installed())
}

/** The trusted modules the admin's start would load, read as it reads them, without migrating them or starting anything. */
async function installedModules(config: Config, db: Database): Promise<readonly AnyModule[]> {
  const { list, dirs } = await loadInstalledAndDevModules(config, db, async (report) => {
    log.warn(`left out: ${report.source}`)
  })
  return (await loadModules(list, { db, migrate: false, moduleDirs: dirs })).plugins
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  const config = loadConfig()
  // The migrations, and the backup before them, run as the database's owner (decision 0007 point 9); the rest as the running role.
  if (!config.DATABASE_OWNER_URL) {
    console.error('DATABASE_OWNER_URL is not set: the migrations run as the database\'s owner (run this in the admin container)')
    return 1
  }
  const db = createDb(config.DATABASE_URL, { max: 1 })
  const owner = createDb(config.DATABASE_OWNER_URL, { max: 1 })
  try {
    await checkDatabase(db, config.DATABASE_URL)
    await checkDatabase(owner, config.DATABASE_OWNER_URL)
    const backup = upgradeBackupFor(config, owner, consoleContext(db, 'migrate'))
    return await runMigrate(argv, {
      pending: () => pendingMigrations(db, { core: config.MIGRATIONS_DIR }),
      backup: async (pending) => {
        await backup.before(pending)
        return backup.taken()
      },
      migrate: () => migrateAsOwner(owner, config.MIGRATIONS_DIR, () => installedModules(config, db)),
      record: (applied, backupId) => recordCoreMigrations(db, applied, backupId, `console@${hostname()}`),
      out: line => console.log(line),
      err: line => console.error(line)
    })
  } finally {
    await Promise.all([db.$client.end(), owner.$client.end()])
  }
}

// Run only when executed directly (the source or the bundled console/migrate.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
