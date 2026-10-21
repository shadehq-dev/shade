import { runMigrations, type Database } from '@shadestack/core/db'
import { visitorUrlWarning } from '../config'
import type { RedisPorts } from '../redis/driver'
import type { Runtime } from './runtime'

/**
 * Start-up, before the first request is served: the database and Redis checks, core migrations (admin role,
 * MIGRATE_ON_START), then the plugins (their own migrations, permissions, blocks, routes), then the content model,
 * which may use plugin blocks. Core jobs and plugins' schedules start next, on the admin role, and last the process
 * follows other containers' changes through messages. Each step is logged, so a start that hangs shows where.
 */
export async function start(runtime: Runtime): Promise<void> {
  const { config } = runtime
  console.info('[shade] starting: checking the database')
  await checkDatabase(runtime.db, config.DATABASE_URL)
  console.info('[shade] checking Redis')
  await checkRedis(runtime.redis, config.REDIS_URL)
  if (config.MIGRATE_ON_START && config.serveAdmin) {
    console.info(`[shade] applying migrations from ${config.MIGRATIONS_DIR}`)
    await runMigrations(runtime.db, config.MIGRATIONS_DIR)
  }
  // Loading the plugins registers the content model too (the collections, with the plugins').
  console.info('[shade] loading plugins')
  await runtime.plugins()
  console.info('[shade] starting jobs')
  await runtime.startJobs()
  // What other containers change (the plugin switch, roles, the sandbox, the Site URL) is announced through Redis
  // (decision 0003 point 3), with a re-read every 60 seconds in case a message is lost.
  console.info('[shade] following changes from other containers')
  await runtime.follow()
  if (config.servePublic) {
    const warning = visitorUrlWarning(config.visitorUrl, await runtime.siteOrigin())
    if (warning) console.warn(`[config] ${warning}`)
  }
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
