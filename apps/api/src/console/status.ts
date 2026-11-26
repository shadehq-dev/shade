/**
 * Says whether an instance is ready, from its database and Redis, without asking the API: whether the database answers,
 * the migrations it lacks (core's and the installed plugins'), whether a worker wrote its heartbeat in the last two
 * minutes, and which plugins load. For a deploy script, a monitor or Shade Desk waiting for an instance to come up.
 * It writes nothing to the database or Redis; the plugins are loaded as `export` loads them.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/status.mjs`):
 *   status [--json]
 *
 * One line per part, `ok` or `failed` with the reason. `--json` prints one object on stdout instead:
 *   { ok, database: { ok, message }, migrations: { ok, core, plugins } | { ok: false, message },
 *     worker: { ok, lastSeenAt, worker } | { ok: false, message }, plugins: { ok, loaded, leftOut } | { ok: false, message } }
 * `core` lists core's pending migrations, `plugins` each plugin's (by name); `leftOut` names the plugins that are
 * installed or switched on but could not be loaded. The log goes to stderr, so stdout holds the report only.
 *
 * Exit code: 0 every part ok, 1 a part is not (the report is printed all the same) or the usage was wrong.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb } from '@shadestack/core/db'
import { configureLog, lastWorkerHeartbeat, WORKER_MISSING_AFTER_MS } from '@shadestack/core/services'
import { pendingMigrations, type MigrationSources, type PendingMigrations } from '@shadestack/core/upgrades'
import { checkDatabase, checkRedis } from '../bootstrap/start.ts'
import { loadConfig } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { createRedisPorts } from '../redis/driver.ts'
import { loadConsolePlugins } from './plugins.ts'

const USAGE = 'usage: status [--json]'

/** How long Redis has to answer. */
const REDIS_TIMEOUT_MS = 3000

type Part<T> = ({ ok: boolean } & T) | { ok: false, message: string }

export interface StatusReport {
  ok: boolean
  database: { ok: boolean, message: string }
  migrations: Part<PendingMigrations>
  worker: Part<{ lastSeenAt: string | null, worker: string | null }>
  plugins: Part<{ loaded: string[], leftOut: string[] }>
}

export interface StatusDeps {
  /** Connects once; throws with why, never with the password. */
  database: () => Promise<void>
  /** The migrations the database lacks: core's, and those of the plugins given. */
  pending: (plugins: NonNullable<MigrationSources['plugins']>) => Promise<PendingMigrations>
  /** Loads the installed plugins as the console does: their names, those left out, and where they keep their migrations. */
  plugins: () => Promise<{ loaded: string[], leftOut: string[], migrations: NonNullable<MigrationSources['plugins']> }>
  /** The last worker heartbeat, or null when none came in for a day; throws when Redis does not answer. */
  heartbeat: () => Promise<{ worker: string, at: number } | null>
  now: () => number
  out: (line: string) => void
}

/** A part with what it says (console text, not an API error: never translated). */
const said = <Ok extends boolean>(ok: Ok, message: string) => ({ ok, message })
const failed = (error: unknown) => said(false, error instanceof Error ? error.message : String(error))

/** Reads every part of the report; a part that cannot be read says why, and the parts after it that need it are not tried. */
export async function readStatus(deps: StatusDeps): Promise<StatusReport> {
  const database = await deps.database().then(() => said(true, 'The database answered.'), failed)
  let migrations: StatusReport['migrations'] = said(false, 'Not read: the database did not answer.')
  let plugins: StatusReport['plugins'] = said(false, 'Not read: the database did not answer.')
  if (database.ok) {
    try {
      const core = await deps.pending([])
      if (core.core.length) {
        // A plugin's code reads core's tables, so the plugins are not loaded on a database that lacks core's migrations.
        migrations = { ok: false, core: core.core, plugins: {} }
        plugins = said(false, 'Not read: core\'s migrations are pending.')
      } else {
        const loaded = await deps.plugins()
        plugins = { ok: !loaded.leftOut.length, loaded: loaded.loaded, leftOut: loaded.leftOut }
        const pending = await deps.pending(loaded.migrations)
        migrations = { ok: !Object.keys(pending.plugins).length, core: [], plugins: pending.plugins }
      }
    } catch (error) {
      if (!('core' in migrations)) migrations = failed(error)
      plugins = failed(error)
    }
  }
  const worker: StatusReport['worker'] = await deps.heartbeat().then((last) => {
    const running = last !== null && deps.now() - last.at < WORKER_MISSING_AFTER_MS
    return { ok: running, lastSeenAt: last ? new Date(last.at).toISOString() : null, worker: last?.worker ?? null }
  }, failed)
  return { ok: database.ok && migrations.ok && worker.ok && plugins.ok, database, migrations, worker, plugins }
}

/** The report as lines: one per part. */
export function statusLines(report: StatusReport, now: number): string[] {
  const line = (name: string, ok: boolean, message: string) => `${name.padEnd(10)} ${ok ? 'ok    ' : 'failed'} ${message}`
  const { migrations, worker, plugins } = report
  const pending = 'core' in migrations
    ? [...migrations.core.map(tag => `core: ${tag}`), ...Object.entries(migrations.plugins).flatMap(([name, tags]) => tags.map(tag => `${name}: ${tag}`))]
    : []
  return [
    line('database', report.database.ok, report.database.message),
    line('migrations', migrations.ok, 'core' in migrations ? (pending.length ? `${pending.length} pending (${pending.join(', ')})` : 'None pending.') : migrations.message),
    line('worker', worker.ok, 'lastSeenAt' in worker
      ? (worker.lastSeenAt ? `Last heartbeat ${Math.round((now - Date.parse(worker.lastSeenAt)) / 1000)} seconds ago, from ${worker.worker}.` : 'No worker heartbeat came in.')
      : worker.message),
    line('plugins', plugins.ok, 'loaded' in plugins
      ? [`Loaded: ${plugins.loaded.join(', ') || 'none'}.`, ...plugins.leftOut.length ? [`Left out: ${plugins.leftOut.join(', ')} (the log says why).`] : []].join(' ')
      : plugins.message)
  ]
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runStatus(argv: string[], deps: StatusDeps & { err: (line: string) => void }): Promise<number> {
  let json: boolean
  try {
    ({ values: { json } } = parseArgs({ args: argv, options: { json: { type: 'boolean', default: false } }, strict: true, allowPositionals: false }))
  } catch (error) {
    deps.err(`${(error as Error).message}\n${USAGE}`)
    return 1
  }
  const report = await readStatus(deps)
  if (json) deps.out(JSON.stringify(report))
  else for (const line of statusLines(report, deps.now())) deps.out(line)
  return report.ok ? 0 : 1
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  // The plugins' loading logs; stdout holds the report only.
  configureLog({ write: line => process.stderr.write(`${line}\n`) })
  const config = loadConfig()
  const db = createDb(config.DATABASE_URL, { max: 1 })
  const redis = createRedisPorts(config.REDIS_URL, { name: 'shade-status', onError: () => {} })
  try {
    return await runStatus(argv, {
      database: () => checkDatabase(db, config.DATABASE_URL),
      pending: plugins => pendingMigrations(db, { core: config.MIGRATIONS_DIR, plugins }),
      plugins: async () => {
        const { loaded, leftOut, migrations } = await loadConsolePlugins(config, db)
        return { loaded: loaded.map(plugin => plugin.name), leftOut, migrations }
      },
      heartbeat: async () => {
        await checkRedis(redis, config.REDIS_URL, REDIS_TIMEOUT_MS)
        return lastWorkerHeartbeat(redis.ports.cache)
      },
      now: () => Date.now(),
      out: line => console.log(line),
      err: line => console.error(line)
    })
  } finally {
    await Promise.all([db.$client.end(), redis.close().catch(() => {})])
  }
}

// Run only when executed directly (the source or the bundled console/status.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
