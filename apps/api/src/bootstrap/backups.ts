import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { createDb, type Database, type DbOrTx } from '@shadestack/core/db'
import { backupSchedules, createS3Objects, log, runBackup, type BackupOptions, type RehearsalOptions, type RestoreSource, type ServiceContext } from '@shadestack/core/services'
import type { BackgroundSchedule } from '@shadestack/core/installed'
import type { Config } from '../config.ts'
import { appliedStamps, countPending, moduleMigrationsTable, readJournal, type PendingMigrations, type UpgradeBackup } from '@shadestack/core/upgrades'

/*
 * Backups on the worker (decision 0007 point 9): where the settings, the child processes and the files of the instance meet the
 * backup engine of core (`features/backups`), which knows none of them. `pg_dump` and `tar` run as child processes whose
 * output streams on through the encryption to the bucket: the worker's memory never holds a dump.
 */

/** How many bytes of a child's error output are kept for the message. */
const STDERR_BYTES = 2000

/**
 * The output of a child process as a stream. It throws when the process cannot start or ends with an error, with the
 * end of what it said on its error output, so a dump that failed halfway is never stored as a good one. If the reader
 * stops early, the process is stopped too.
 */
export async function* streamOf(command: string, args: readonly string[], env: NodeJS.ProcessEnv): AsyncGenerator<Buffer> {
  const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_BYTES)
  })
  const ended = new Promise<number | string>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => resolve(code ?? signal ?? 'unknown'))
  })
  // A start that failed rejects before anyone awaits it: said once, below.
  ended.catch(() => {})
  try {
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) yield chunk
    const result = await ended
    if (result !== 0) throw new Error(`${command} failed (${typeof result === 'number' ? `exit ${result}` : result}): ${stderr.trim() || 'no message'}`)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
}

/**
 * Gives a stream to a child process as its input (`pg_restore`, `tar -x`) and waits for it to end. It throws, with the
 * end of what the process said on its error output, when it cannot start or ends with an error; a stream that throws
 * stops the process.
 */
export async function pipeInto(command: string, args: readonly string[], env: NodeJS.ProcessEnv, source: AsyncIterable<Uint8Array>): Promise<void> {
  const child = spawn(command, args, { env, stdio: ['pipe', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_BYTES)
  })
  const ended = new Promise<number | string>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => resolve(code ?? signal ?? 'unknown'))
  })
  ended.catch(() => {})
  // The process may stop reading before the end (an error in the dump): the write then fails with EPIPE, and its own message is the one to give.
  child.stdin.on('error', () => {})
  try {
    for await (const chunk of source) {
      if (child.stdin.destroyed) break
      if (!child.stdin.write(chunk)) {
        // Wait for the pipe to drain (or to close), and leave no listener behind.
        await new Promise<void>((resolve) => {
          const done = () => {
            child.stdin.off('drain', done)
            child.stdin.off('close', done)
            resolve()
          }
          child.stdin.once('drain', done)
          child.stdin.once('close', done)
        })
      }
    }
    child.stdin.end()
    const result = await ended
    if (result !== 0) throw new Error(`${command} failed (${typeof result === 'number' ? `exit ${result}` : result}): ${stderr.trim() || 'no message'}`)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
}

/** The connection settings of `DATABASE_URL` as the environment `pg_dump` reads, so the password is never on a command line. */
export function pgEnvironment(databaseUrl: string, path = process.env.PATH ?? ''): NodeJS.ProcessEnv {
  const url = new URL(databaseUrl)
  const sslmode = url.searchParams.get('sslmode') ?? (url.searchParams.get('ssl') === 'true' ? 'require' : undefined)
  return {
    PATH: path,
    PGHOST: url.hostname,
    ...(url.port ? { PGPORT: url.port } : {}),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')),
    ...(sslmode ? { PGSSLMODE: sslmode } : {})
  }
}

/** The migrations applied, read inside the backup's snapshot: core's tags from the image's journal, and each module's history stamps. */
export async function appliedMigrations(tx: DbOrTx, migrationsDir: string) {
  const stamps = async (table: string) => (await tx.execute<{ created_at: string }>(sql`select created_at from drizzle.${sql.identifier(table)}`)).map(row => Number(row.created_at))
  const core = new Set(await stamps('__drizzle_migrations').catch(() => []))
  const histories = await tx.execute<{ table_name: string }>(sql`select table_name from information_schema.tables where table_schema = 'drizzle' and table_name like '\\_\\_drizzle\\_migrations\\_%' order by table_name`)
  const modules: Record<string, number[]> = {}
  for (const { table_name } of histories) modules[table_name.replace('__drizzle_migrations_', '')] = await stamps(table_name)
  return { core: (await readJournal(migrationsDir)).filter(entry => core.has(entry.when)).map(entry => entry.tag), modules }
}

/** What `pg_dump` is run with: the custom format, joined to the backup's snapshot (the database comes from `PGDATABASE`). */
export function pgDumpArgs(snapshot: string): string[] {
  return ['--format=custom', '--no-password', `--snapshot=${snapshot}`]
}

/**
 * What `pg_restore` is run with, reading the dump from its input. No owners or privileges: the database's own user owns
 * what comes back. Stops at the first error, so a half restore is never a good one.
 */
export function pgRestoreArgs(database: string): string[] {
  return ['--no-owner', '--no-privileges', '--no-password', '--exit-on-error', '--dbname', database]
}

/**
 * The engine's settings from the configuration: the dump, the media tar and where they go. `pg_dump` reads the
 * database at `databaseUrl`: the backup role's on the worker (decision 0007 point 9), the owner's for the backup before
 * migrations; never the running role's, which row-level security limits.
 */
export function backupOptionsFor(config: Config, databaseUrl: string): Omit<BackupOptions, 'db' | 'reader' | 'signal'> | null {
  const backups = config.backups
  if (!backups) return null
  const target = createS3Objects({
    owner: 'backups',
    bucket: backups.bucket,
    region: backups.region,
    ...(backups.endpoint ? { endpoint: backups.endpoint } : {}),
    accessKeyId: backups.accessKeyId,
    secretAccessKey: backups.secretAccessKey,
    forcePathStyle: backups.forcePathStyle,
    ...(backups.prefix ? { prefix: backups.prefix } : {}),
    publicBaseUrl: 'https://backups.invalid'
  })
  const local = config.STORAGE_DRIVER === 'local' && existsSync(config.STORAGE_LOCAL_ROOT)
  return {
    target,
    key: backups.key,
    keep: backups.keep,
    mediaDriver: config.STORAGE_DRIVER,
    dump: (snapshot) => {
      // The id comes from Postgres, and is checked all the same: it goes on a command line.
      if (!/^[0-9A-F-]+$/.test(snapshot)) throw new Error('Postgres gave a snapshot id that is not one')
      return streamOf(backups.pgDump, pgDumpArgs(snapshot), pgEnvironment(databaseUrl))
    },
    ...(local ? { media: () => streamOf('tar', ['-c', '-C', config.STORAGE_LOCAL_ROOT, '.'], { PATH: process.env.PATH ?? '' }) } : {}),
    migrations: tx => appliedMigrations(tx, config.MIGRATIONS_DIR)
  }
}

/** Where the backups are: the target and the key, as the restore command, the rehearsal and the migrations' backup read them. */
export function restoreSourceFor(config: Config): RestoreSource | null {
  // Only where the backups are: nothing is dumped.
  const options = backupOptionsFor(config, '')
  return options ? { target: options.target, key: options.key } : null
}

/** What restoring the database part into `databaseUrl` runs: `pg_restore` reading the dump from its input. */
export function restoreDatabaseInto(config: Config, databaseUrl: string) {
  const program = config.backups?.pgRestore ?? 'pg_restore'
  return (stream: AsyncIterable<Uint8Array>) => pipeInto(program, pgRestoreArgs(pgEnvironment(databaseUrl).PGDATABASE ?? ''), pgEnvironment(databaseUrl), stream)
}

/** What restoring the media tar into the local volume runs. */
export function extractMediaInto(config: Config) {
  return (stream: AsyncIterable<Uint8Array>) => pipeInto('tar', ['-x', '-C', config.STORAGE_LOCAL_ROOT], { PATH: process.env.PATH ?? '' }, stream)
}

/** The rehearsal's settings, where an operator gave a scratch database (`SHADE_BACKUP_REHEARSAL_DATABASE_URL`), else null. */
export function rehearsalOptionsFor(config: Config): Omit<RehearsalOptions, 'db' | 'signal'> | null {
  const url = config.backups?.rehearsalDatabaseUrl
  const source = restoreSourceFor(config)
  if (!url || !source) return null
  return {
    scratch: createDb(url, { max: 2 }),
    source,
    restoreDatabase: restoreDatabaseInto(config, url),
    migrations: tx => appliedMigrations(tx, config.MIGRATIONS_DIR)
  }
}

/**
 * The backups' schedules for this worker (`backups.run`, `backups.check` and, with a scratch database, `backups.rehearse`),
 * none without `SHADE_BACKUP_URL`. `db` is the running role's, for their records; `reader` the backup role's
 * (DATABASE_BACKUP_URL), for the snapshot `pg_dump` joins, opened only where backups are set up.
 */
export function backupSchedulesFor(config: Config, db: Database, reader: () => Database, siteTimeZone: () => Promise<string>): BackgroundSchedule[] {
  const options = backupOptionsFor(config, config.DATABASE_BACKUP_URL)
  const backup = options && { ...options, reader: reader() }
  const backups = config.backups
  if (!backup || !backups) return []
  const rehearsal = rehearsalOptionsFor(config)
  return backupSchedules({
    db,
    defaults: { cron: backups.cron, keep: backups.keep },
    timeZone: async () => backups.timeZone ?? await siteTimeZone(),
    backup,
    ...(rehearsal ? { rehearsal } : {})
  })
}

/**
 * The backup before migrations, the kernel's `UpgradeBackup` port (decision 0004 point 6, decision 0007 point 9.5;
 * `SHADE_BACKUP_BEFORE_MIGRATE`, on by default where backups are set up): taken by the admin container before it
 * applies core's migrations the database lacks, named after the last one the database holds
 * (`backup-<time>-from-0038`), or, when only modules' migrations are pending, before those (`backup-<time>-modules`).
 * One per start at most: a backup before core's already holds what the modules' would change. When it fails it throws,
 * so the container stops with the reason and the migrations are not applied. A database with no migrations yet (a new
 * instance), or modules none of whose migrations ran yet (new installs), have nothing to back up. It keeps no record in
 * `backup_runs`: that table may be one of the migrations about to run.
 */
export function upgradeBackupFor(config: Config, db: Database, ctx: ServiceContext, options = backupOptionsFor(config, config.DATABASE_OWNER_URL)): UpgradeBackup {
  let taken: string | null = null
  return {
    taken: () => taken,
    async before(pending: PendingMigrations) {
      if (taken || !options || !config.backups?.beforeMigrate || !countPending(pending)) return
      const waiting = new Set(pending.core)
      const last = (await readJournal(config.MIGRATIONS_DIR)).filter(entry => !waiting.has(entry.tag)).at(-1)
      if (!last) {
        log.info('a new database: no backup before the first migrations')
        return
      }
      const plugins = Object.keys(pending.modules)
      if (!pending.core.length) {
        const ran = await Promise.all(plugins.map(async name => (await appliedStamps(db, moduleMigrationsTable(name))).size > 0))
        if (!ran.some(Boolean)) {
          log.info('new plugins: no backup before their first migrations')
          return
        }
      }
      const count = countPending(pending)
      log.info(pending.core.length
        ? `taking a backup before applying ${count} migration${count === 1 ? '' : 's'} (the database holds up to ${last.tag})`
        : `taking a backup before applying ${count} plugin migration${count === 1 ? '' : 's'} (${plugins.join(', ')})`)
      try {
        const manifest = await runBackup(ctx, { ...options, db, reader: db, reason: 'migration', note: pending.core.length ? `from-${last.tag.split('_')[0]}` : 'modules', record: false })
        taken = manifest.id
      } catch (cause) {
        throw new Error(`The backup before the migrations failed, so they were not applied: ${cause instanceof Error ? cause.message : 'unknown error'}. Fix the backup target, or set SHADE_BACKUP_BEFORE_MIGRATE=false to migrate without one.`, { cause })
      }
    }
  }
}
