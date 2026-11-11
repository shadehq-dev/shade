/**
 * Lists, checks and restores SHADE's own backups (decision 0035 point 6).
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/restore.mjs`):
 *   node console/restore.mjs list                         the backups in the bucket, newest first
 *   node console/restore.mjs check <backup>               reads every part through: hashes, sizes and every encrypted frame
 *   node console/restore.mjs restore <backup>             restores into DATABASE_URL, which must be empty
 *   node console/restore.mjs restore <backup> --replace   empties DATABASE_URL first, after the instance's name is typed back
 *
 * It reads the same settings as the API (SHADE_BACKUP_URL, SHADE_BACKUP_KEY, the bucket's keys, DATABASE_URL,
 * STORAGE_LOCAL_ROOT), so run it where the API runs, with the API stopped. `pg_restore` and `tar` must be on the path (the
 * image has them).
 *
 * `restore` checks the backup first (a damaged or changed one is refused before anything is emptied or written), then restores
 * the database and, when the backup holds media and the instance stores them locally, the uploads. It then compares what
 * came back with the manifest: the migrations, every table's rows and a sample of private files. Finally it lists the
 * erasures of personal data (`privacy.erase`) the database being replaced held after the backup was taken: they are not in
 * the backup, so an admin does them again, and the person who asked to be forgotten does not come back. Start the API
 * afterwards: it applies any newer migrations.
 *
 * Exit code: 0 done, 1 refused or failed, 2 restored but the check found a difference.
 */
import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb, type Database } from '@shadestack/core/db'
import { checkBackup, emptyDatabase, erasuresSince, isDatabaseEmpty, listBackups, restoreBackup, verifyRestored, type RestoredChecks, type RestoreSource } from '@shadestack/core/services'
import { appliedMigrations, extractMediaInto, restoreDatabaseInto, restoreSourceFor } from '../bootstrap/backups.ts'
import { loadConfig, type Config } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'

const USAGE = 'usage: restore list | check <backup> | restore <backup> [--replace]'

export interface RestoreDeps {
  config: Config
  source: RestoreSource
  /** The instance's database (`DATABASE_URL`). */
  open: () => Database
  /** The migrations a database holds, as the manifest records them (`appliedMigrations`). */
  migrations: RestoredChecks['migrations']
  /** Closes what `open` gave. */
  close: (db: Database) => Promise<void>
  restoreDatabase: (stream: AsyncIterable<Uint8Array>) => Promise<void>
  extractMedia: (stream: AsyncIterable<Uint8Array>) => Promise<void>
  /** Asks a question on the terminal; resolves to the answer. */
  ask: (question: string) => Promise<string>
  out: (line: string) => void
}

/** What a replace asks to be typed back: the instance's address, as its operator knows it. */
export const instanceName = (config: Config): string => new URL(config.apiUrl).host

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`

/** Runs the command; returns the exit code. */
export async function runRestore(argv: string[], deps: RestoreDeps): Promise<number> {
  const { source, out } = deps
  let parsed: ReturnType<typeof parseArgs<{ options: { replace: { type: 'boolean' } }, allowPositionals: true }>>
  try {
    parsed = parseArgs({ args: argv, options: { replace: { type: 'boolean' } }, allowPositionals: true })
  } catch {
    out(USAGE)
    return 1
  }
  const [command, id, ...extra] = parsed.positionals
  if (extra.length || (parsed.values.replace && command !== 'restore')) {
    out(USAGE)
    return 1
  }

  if (command === 'list' && !id) {
    const backups = await listBackups(source)
    if (!backups.length) out('No backups in the bucket.')
    for (const backup of backups) {
      const { manifest } = backup
      out(manifest
        ? `${backup.id}  ${manifest.createdAt}  SHADE ${manifest.shadeVersion}  ${manifest.reason}  ${megabytes(manifest.parts.reduce((total, part) => total + part.bytes, 0))}  ${manifest.parts.map(part => part.name).join('+')}`
        : `${backup.id}  cannot be opened: ${backup.problem}`)
    }
    return 0
  }

  if (command === 'check' && id) {
    try {
      const manifest = await checkBackup(source, id)
      out(`${id} checks out: ${manifest.parts.length} part${manifest.parts.length === 1 ? '' : 's'}, every hash, size and encrypted frame matched.`)
      return 0
    } catch (error) {
      out(`${id} does not check out: ${(error as Error).message}`)
      return 1
    }
  }

  if (command === 'restore' && id) return restore(id, parsed.values.replace === true, deps)
  out(USAGE)
  return 1
}

async function restore(id: string, replace: boolean, deps: RestoreDeps): Promise<number> {
  const { config, source, out } = deps
  const db = deps.open()
  try {
    const empty = await isDatabaseEmpty(db)
    if (!empty && !replace) {
      out('The database is not empty. Nothing was changed.')
      out('Restore into an empty database, or add --replace to empty this one first (it asks for the instance\'s name).')
      return 1
    }
    // The backup is read through first: a damaged one is found before anything of the database is lost.
    out(`Checking ${id}...`)
    let manifest
    try {
      manifest = await checkBackup(source, id)
    } catch (error) {
      out(`${id} does not check out, so nothing was changed: ${(error as Error).message}`)
      return 1
    }
    // What this database holds of erasures made after the backup, read before it is emptied.
    let erasures: Awaited<ReturnType<typeof erasuresSince>> = []
    if (!empty) {
      const name = instanceName(config)
      const answer = (await deps.ask(`This empties the database and replaces it with ${id} (${manifest.createdAt}). Type ${name} to go on: `)).trim()
      if (answer !== name) {
        out('That is not the instance\'s name. Nothing was changed.')
        return 1
      }
      erasures = await erasuresSince(db, new Date(manifest.createdAt)).catch(() => [])
      await emptyDatabase(db)
    }

    out('Restoring the database...')
    await restoreBackup(source, id, {
      database: deps.restoreDatabase,
      ...(manifest.media.driver === 'local' && config.STORAGE_DRIVER === 'local' ? { media: deps.extractMedia } : {})
    }, undefined, { checked: true })
    if (manifest.media.driver === 's3') out('The media were in a bucket, which a backup does not copy: use the bucket as it is (its versioning keeps older versions).')
    else if (config.STORAGE_DRIVER !== 'local') out('The backup holds media from a local volume, and this instance stores them in S3: they were not restored.')

    const { problems, tables } = await verifyRestored(db, manifest, { migrations: deps.migrations })
    if (problems.length) {
      out('The restore finished, but what came back differs from the backup:')
      for (const problem of problems) out(`  - ${problem}`)
      return 2
    }
    out(`Restored ${id}: ${tables} tables, the migrations and the sample of private files match the backup.`)
    if (erasures.length) {
      out(`${erasures.length} erasure${erasures.length === 1 ? ' was' : 's were'} made after this backup and are not in it. Do ${erasures.length === 1 ? 'it' : 'them'} again before the instance is used:`)
      for (const erasure of erasures) out(`  - ${erasure.at.toISOString()} by ${erasure.by ?? 'unknown'}: ${erasure.summary}`)
    } else if (empty) {
      out('Erasures of personal data made after this backup are not in it. Check your records, and do them again.')
    }
    out('Start the API now: it applies any newer migrations.')
    return 0
  } finally {
    await deps.close(db)
  }
}

/** Reads a line from the terminal. */
async function askOnTerminal(question: string): Promise<string> {
  const lines = createInterface({ input: process.stdin, output: process.stderr })
  try {
    return await lines.question(question)
  } finally {
    lines.close()
  }
}

export async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  const config = loadConfig()
  const source = restoreSourceFor(config)
  if (!source) {
    console.error('SHADE_BACKUP_URL is not set: there is no bucket to read backups from.')
    return 1
  }
  return runRestore(argv, {
    config,
    source,
    open: () => createDb(config.DATABASE_URL, { max: 2 }),
    migrations: tx => appliedMigrations(tx, config.MIGRATIONS_DIR),
    close: async (db) => {
      await db.$client.end()
    },
    restoreDatabase: restoreDatabaseInto(config, config.DATABASE_URL),
    extractMedia: extractMediaInto(config),
    ask: askOnTerminal,
    out: line => console.log(line)
  })
}

// Run only when executed directly (the source or the bundled console/restore.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
