import { hostname } from 'node:os'
import { assertRunningRole, runMigrations, type Database } from '@shadestack/core/db'
import { pendingMigrations, recordUpgrade, updateRebuildReason, upgradeInOrder } from '@shadestack/core/upgrades'
import { accountUrlWarning } from '../config.ts'
import type { RedisPorts } from '../redis/driver.ts'
import { waitForMigrations, waitForStagedPackages } from './migrations.ts'
import type { Runtime } from './runtime.ts'
import { assertRowSecurity, guardedTableNames, issueOwnerSetupCode, log, logHereOnly, OWNER_CODE_MS, ownerSetupOpen, SHADE_VERSION, switchInStagedPackages, systemContext, useBreakers, useOutboundCounters } from '@shadestack/core/services'
import { baseContext } from '../http/context.ts'

/**
 * Start-up, before the first request is served: the database checks (it answers, and DATABASE_URL's role is one that
 * row-level security applies to), the Redis check, core migrations (admin role, MIGRATE_ON_START, after the backup, as
 * the owner), then the modules (their own migrations after the backup, or the wait for them;
 * permissions, routes), then the content model, which may hold modules' collections; the container that migrated
 * writes a row of the upgrade history; every table it uses must have row-level security on; last the process follows other containers' changes through messages. Each
 * step is logged, so a start that hangs shows where. The schedules start after this, on the worker container role
 * (bootstrap/worker.ts, from server.ts).
 */
export async function start(runtime: Runtime): Promise<void> {
  const { config } = runtime
  log.info('starting: checking the database')
  await checkDatabase(runtime.db, config.DATABASE_URL)
  // A superuser, a BYPASSRLS role or a table's owner would skip row-level security: the start stops (decision 0007 point 9).
  await assertRunningRole(runtime.db)
  log.info('checking Redis')
  await checkRedis(runtime.redis, config.REDIS_URL)
  // The circuit breakers for outside services are shared through Redis by every container role (decision 0018 point 13).
  useBreakers(runtime.redis.ports.breakers)
  // The modules' limits on calls out count on the same Redis (decision 0011 point 13).
  useOutboundCounters(runtime.redis.ports.counters)
  if (config.MIGRATE_ON_START && config.serveAdmin) {
    // The upgrade's order, written once in the kernel (decision 0004 point 6): the backup (where backups are set up; if
    // it fails, nothing migrates), core's migrations, the modules' (the loader asks the same backup port), then the
    // history row. Loading the modules registers the content model too (the collections, with the modules').
    await upgradeInOrder({
      pendingCore: () => pendingMigrations(runtime.db, { core: config.MIGRATIONS_DIR }),
      backup: runtime.upgradeBackup,
      migrateCore: async () => {
        log.info(`applying migrations from ${config.MIGRATIONS_DIR}`)
        await runMigrations(runtime.ownerDb, config.MIGRATIONS_DIR)
      },
      switchStaged: () => switchInStaged(runtime),
      loadModules: async () => {
        log.info('loading plugins')
        const loaded = await runtime.plugins()
        return { loaded, migrated: loaded.migrated }
      },
      record: (migrations, loaded, backupId) => recordUpgradeAtStart(runtime, migrations, loaded.plugins, backupId)
    })
    await runtime.closeOwnerDb()
  } else {
    // This container never migrates: it waits for the admin to (decision 0004 point 13.2), and for the modules'
    // migrations once it knows its modules (`runtime.plugins`).
    await waitForMigrations(runtime, { core: config.MIGRATIONS_DIR }, { waitMs: config.SHADE_MIGRATION_WAIT_MS })
    // The module packages staged for this SHADE are switched in by the admin container too (batch UP2): this one loads
    // their new versions, never the ones they replace.
    await waitForStagedPackages(runtime, { waitMs: config.SHADE_MIGRATION_WAIT_MS })
    log.info('loading plugins')
    await runtime.plugins()
  }
  // Every table this process uses has row-level security on, or the start stops (decision 0019 point 8.2).
  await assertRowSecurity(runtime.db, guardedTableNames())
  // What other containers change (the module switch, roles, the sandbox, the Site URL) is announced through Redis
  // (decision 0007 point 3), with a re-read every 60 seconds in case a message is lost.
  log.info('following changes from other containers')
  await runtime.follow()
  if (config.serveAdmin) await printOwnerSetupCode(runtime)
  if (config.servePublic) {
    const warning = accountUrlWarning(config.accountUrl, await runtime.siteOrigin(), config.accountCookieDomain)
    if (warning) log.warn(warning)
  }
}

/** How often the owner link is printed again while no owner exists. */
export const OWNER_LINK_REPEAT_MS = 5 * 60_000

/**
 * On a fresh instance (no team member yet), the one-time code that opens "Create the owner account" on the admin's
 * address (decision 0009 point 2). It goes to this container's log and nowhere else: not over OTLP, not to the
 * database or the error log; Redis keeps only its hash, for an hour.
 *
 * Printed as a block of its own, so it stands out in a log view, and again every `repeatMs` until an owner exists, so
 * it is found without a restart: the same code while it works, a new one when it is about to expire. The timer is
 * unref'd (it never keeps the process alive) and stops by itself once an owner exists or the container is stopping;
 * the returned function stops it too.
 */
export async function printOwnerSetupCode(runtime: Pick<Runtime, 'db' | 'redis' | 'config'> & Partial<Pick<Runtime, 'lifecycle'>>, repeatMs = OWNER_LINK_REPEAT_MS): Promise<() => void> {
  const issue = () => issueOwnerSetupCode({ db: runtime.db, cache: runtime.redis.ports.cache })
  const first = await issue()
  if (!first) return () => {}
  let code = first
  let issuedAt = Date.now()
  const print = () => printOwnerLinkBlock(`${runtime.config.adminUrl}/create-owner`, code, issuedAt + OWNER_CODE_MS, repeatMs)
  print()
  let inFlight = false
  const timer = setInterval(() => {
    // A round still reading the database is not started over.
    if (inFlight) return
    inFlight = true
    void (async () => {
      try {
        if (runtime.lifecycle?.stopping || !await ownerSetupOpen(runtime)) return void clearInterval(timer)
        // The code lasts an hour: before it ends, a new one (an earlier one stays valid to its end).
        if (Date.now() - issuedAt >= OWNER_CODE_MS - 2 * repeatMs) {
          const renewed = await issue()
          if (!renewed) return void clearInterval(timer)
          code = renewed
          issuedAt = Date.now()
        }
        print()
      } catch (error) {
        log.warn('could not repeat the owner link', { error })
      } finally {
        inFlight = false
      }
    })()
  }, repeatMs)
  timer.unref()
  return () => clearInterval(timer)
}

function printOwnerLinkBlock(url: string, code: string, expires: number, repeatMs: number): void {
  const marker = '=================== SHADE: CREATE THE OWNER ACCOUNT ==================='
  logHereOnly('')
  logHereOnly(marker)
  logHereOnly(`No team member yet. Open ${url} and enter this code to create the owner account: ${code}`)
  logHereOnly(`The code works once, until ${new Date(expires).toISOString().slice(11, 16)} UTC. This message repeats every ${Math.round(repeatMs / 60_000)} minutes until the owner exists.`)
  logHereOnly(marker)
  logHereOnly('')
}

/**
 * Switches in the module packages staged for this SHADE (batch UP2), saying in the log what switched in and what was
 * dropped, and why; a dropped package goes to the error log too, under its module.
 */
async function switchInStaged(runtime: Runtime): Promise<void> {
  const { switched, dropped } = await switchInStagedPackages(systemContext(baseContext(runtime, 'cli'), 'staged packages'))
  for (const { name, from, to } of switched) log.info(`staged package switched in: ${name} ${from} to ${to}`)
  for (const { name, version, problem } of dropped) {
    log.warn(`not switching in the staged ${name} package ${version}: ${problem}`)
    await runtime.reportError({ source: `package:${name}`, plugin: name, error: Object.assign(new Error(`The staged ${name} package ${version} was dropped: ${problem}`), { name: 'ModuleLoadError' }) })
  }
}

/**
 * The upgrade history's row for this start (decision 0004 point 6), written when a migration ran or a version changed,
 * and the rebuild an update asks for (point 5). A failure is logged, never a reason to stop: the migrations are in,
 * and the instance can serve.
 */
async function recordUpgradeAtStart(runtime: Runtime, migrations: { core: string[], plugins: Record<string, string[]> }, plugins: readonly { name: string, version: string }[], backupId: string | null): Promise<void> {
  try {
    const row = await recordUpgrade(runtime.db, {
      shadeVersion: SHADE_VERSION,
      plugins: Object.fromEntries(plugins.map(plugin => [plugin.name, plugin.version])),
      migrations,
      ranBy: `${runtime.config.SHADE_API_ROLE}@${hostname()}`,
      backupId
    })
    if (!row) return
    log.info(`upgrade recorded: SHADE ${row.shadeFrom ?? '(new)'} to ${row.shadeTo}`)
    // A site rebuilds after an update (decision 0004 point 5), so new rendering code reaches static pages: one burst
    // of the rebuild trigger, as a publish asks for one (held while the instance is in maintenance).
    const reason = updateRebuildReason(row)
    if (reason) runtime.rebuild.request(reason, null)
  } catch (error) {
    log.error('could not record the upgrade in the history', { error })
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
      + 'docker-compose.yml (postgres://shade_app:shade_app@localhost:5432/shade) and Postgres must run (docker compose up -d postgres).',
      { cause }
    )
  }
}

/**
 * Redis answers (decision 0007 point 2: the API refuses to start without it); fails with what to check (REDIS_URL,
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
