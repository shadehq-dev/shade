import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@shadestack/core/db'
import { backupSchedules, createS3Objects, type BackupOptions } from '@shadestack/core/services'
import type { BackgroundSchedule } from '@shadestack/core/plugins'
import type { Config } from '../config.ts'
import { readJournal } from './migrations.ts'

/*
 * Backups on the worker (decision 0035): where the settings, the child processes and the files of the instance meet the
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

/** The migrations applied, read inside the backup's snapshot: core's tags from the image's journal, and each plugin's history stamps. */
export async function appliedMigrations(tx: DbOrTx, migrationsDir: string) {
  const stamps = async (table: string) => (await tx.execute<{ created_at: string }>(sql`select created_at from drizzle.${sql.identifier(table)}`)).map(row => Number(row.created_at))
  const core = new Set(await stamps('__drizzle_migrations').catch(() => []))
  const histories = await tx.execute<{ table_name: string }>(sql`select table_name from information_schema.tables where table_schema = 'drizzle' and table_name like '\\_\\_drizzle\\_migrations\\_%' order by table_name`)
  const plugins: Record<string, number[]> = {}
  for (const { table_name } of histories) plugins[table_name.replace('__drizzle_migrations_', '')] = await stamps(table_name)
  return { core: (await readJournal(migrationsDir)).filter(entry => core.has(entry.when)).map(entry => entry.tag), plugins }
}

/** The engine's settings from the configuration: the dump, the media tar and where they go. */
export function backupOptionsFor(config: Config): Omit<BackupOptions, 'db' | 'signal'> | null {
  const backups = config.backups
  if (!backups) return null
  const target = createS3Objects({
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
      return streamOf(backups.pgDump, ['--format=custom', '--no-password', `--snapshot=${snapshot}`], pgEnvironment(config.DATABASE_URL))
    },
    ...(local ? { media: () => streamOf('tar', ['-c', '-C', config.STORAGE_LOCAL_ROOT, '.'], { PATH: process.env.PATH ?? '' }) } : {}),
    migrations: tx => appliedMigrations(tx, config.MIGRATIONS_DIR)
  }
}

/** The backups' schedules for this worker (core's `backups.run` and `backups.check`), none without `SHADE_BACKUP_URL`. */
export function backupSchedulesFor(config: Config, db: Parameters<typeof backupSchedules>[0]['db']): BackgroundSchedule[] {
  const backup = backupOptionsFor(config)
  if (!backup || !config.backups) return []
  return backupSchedules({ db, cron: config.backups.cron, ...(config.backups.timeZone ? { timeZone: config.backups.timeZone } : {}), backup })
}
