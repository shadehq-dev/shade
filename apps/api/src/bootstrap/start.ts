import { runMigrations, type Database } from '@shadestack/core/db'
import { userUrlWarning } from '../config.ts'
import type { RedisPorts } from '../redis/driver.ts'
import { baseContext } from '../http/context.ts'
import { backupBeforeMigrating } from './backups.ts'
import { missingMigrations } from './migrations.ts'
import type { Runtime } from './runtime.ts'
import { log, systemContext, useBreakers } from '@shadestack/core/services'

/**
 * Start-up, before the first request is served: the database and Redis checks, core migrations (admin role,
 * MIGRATE_ON_START), then the plugins (their own migrations, permissions, routes), then the content model, which may
 * hold plugins' collections; last the process follows other containers' changes through messages. Each step is
 * logged, so a start that hangs shows where. The schedules start after this, on the worker container role
 * (bootstrap/worker.ts, from server.ts).
 */
export async function start(runtime: Runtime): Promise<void> {
  const { config } = runtime
  log.info('starting: checking the database')
  await checkDatabase(runtime.db, config.DATABASE_URL)
  log.info('checking Redis')
  await checkRedis(runtime.redis, config.REDIS_URL)
  // The circuit breakers for outside services are shared through Redis by every container role (decision 0019 point 13).
  useBreakers(runtime.redis.ports.breakers)
  if (config.MIGRATE_ON_START && config.serveAdmin) {
    // A backup first (decision 0003 point 9.5), where backups are set up: if it fails, the migrations do not run.
    await backupBeforeMigrating(config, runtime.db, systemContext(baseContext(runtime, 'cli'), 'backups.migrate'))
    log.info(`applying migrations from ${config.MIGRATIONS_DIR}`)
    await runMigrations(runtime.db, config.MIGRATIONS_DIR)
  } else {
    // This container never migrates: it waits for the admin to (decision 0002 point 15.2).
    await waitForMigrations(runtime, { waitMs: config.SHADE_MIGRATION_WAIT_MS })
  }
  // Loading the plugins registers the content model too (the collections, with the plugins').
  log.info('loading plugins')
  await runtime.plugins()
  // What other containers change (the plugin switch, roles, the sandbox, the Site URL) is announced through Redis
  // (decision 0003 point 3), with a re-read every 60 seconds in case a message is lost.
  log.info('following changes from other containers')
  await runtime.follow()
  if (config.servePublic) {
    const warning = userUrlWarning(config.userUrl, await runtime.siteOrigin())
    if (warning) log.warn(warning)
  }
}

export interface MigrationWait {
  /** How long to wait before giving up (`SHADE_MIGRATION_WAIT_MS`). */
  waitMs: number
  /** How often to look again (default 5 seconds). */
  everyMs?: number
}

/**
 * Waits until the database holds every core migration this image carries (decision 0002 point 15.2), checking every 5
 * seconds; `/health` says not ready meanwhile (`lifecycle.migrations`). Fails with what to do when they never come.
 * Returns early when the container starts to stop.
 */
export async function waitForMigrations(runtime: Pick<Runtime, 'db' | 'lifecycle'> & { config: Pick<Runtime['config'], 'MIGRATIONS_DIR'> }, options: MigrationWait): Promise<void> {
  const { db, lifecycle, config } = runtime
  const everyMs = options.everyMs ?? 5000
  const started = Date.now()
  let missing = await missingMigrations(db, config.MIGRATIONS_DIR)
  while (missing.length) {
    if (lifecycle.stopping) return
    lifecycle.migrations = 'waiting'
    if (Date.now() - started >= options.waitMs) {
      throw new Error(
        `The database is missing ${missing.length} of the migrations this image carries (${missing[0]}${missing.length > 1 ? `, and ${missing.length - 1} more` : ''}) `
        + `after waiting ${Math.round(options.waitMs / 1000)} seconds. Start the admin container (it migrates, MIGRATE_ON_START) or run the migrations, then start this one again.`
      )
    }
    log.info(`waiting for the database to hold ${missing.length} migration${missing.length === 1 ? '' : 's'} of this image (the admin container applies them)`)
    await new Promise(resolve => setTimeout(resolve, everyMs))
    missing = await missingMigrations(db, config.MIGRATIONS_DIR)
  }
  lifecycle.migrations = 'applied'
}

/** Connects once; fails with what to check (DATABASE_URL, the dev Postgres) instead of a bare driver error. */
export async function checkDatabase(db: Database, url: string): Promise<void> {
  try {
    await db.$client`select 1`
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    throw new Error(
      `Cannot reach the database at ${redact(url)}: ${reason}. Check DATABASE_URL; in development it must match `
      + 'docker-compose.yml (postgres://shade:shade@localhost:5432/shade) and Postgres must run (docker compose up -d postgres).',
      { cause }
    )
  }
}

/**
 * Redis answers (decision 0003 point 2: the API refuses to start without it); fails with what to check (REDIS_URL,
 * the development Redis) instead of a bare driver error, never with the password.
 */
export async function checkRedis(redis: Pick<RedisPorts, 'ping'>, url: string, timeoutMs = 10_000): Promise<void> {
  try {
    await redis.ping(timeoutMs)
  } catch (cause) {
    const password = new URL(url).password
    const message = cause instanceof Error ? cause.message : String(cause)
    const reason = password ? message.replaceAll(password, '***') : message
    throw new Error(
      `Cannot reach Redis at ${redact(url)}: ${reason}. Check REDIS_URL and its password; in development it must match `
      + 'docker-compose.yml (redis://:shade@localhost:6379) and Redis must run (docker compose up -d redis).',
      { cause }
    )
  }
}

function redact(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.password) parsed.password = '***'
    return parsed.toString()
  } catch {
    return '(not a valid URL)'
  }
}
