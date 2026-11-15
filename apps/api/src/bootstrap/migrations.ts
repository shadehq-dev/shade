import type { Database } from '@shadestack/core/db'
import { countPending, firstPending, pendingMigrations, type MigrationSources } from '@shadestack/core/upgrades'
import { log } from '@shadestack/core/services'
import type { Lifecycle } from './lifecycle.ts'

export interface MigrationWait {
  /** How long to wait before giving up (`SHADE_MIGRATION_WAIT_MS`). */
  waitMs: number
  /** How often to look again (default 5 seconds). */
  everyMs?: number
}

/**
 * Waits until the database holds every migration of `sources` (decision 0002 point 15.2): core's this image carries,
 * before the plugins are read, and then the plugins' of this start, before they load. It checks every 5 seconds;
 * `/health` says not ready meanwhile (`lifecycle.migrations`). Fails with what to do when they never come. Returns
 * early when the container starts to stop.
 */
export async function waitForMigrations(runtime: { db: Database, lifecycle: Lifecycle }, sources: MigrationSources, options: MigrationWait): Promise<void> {
  const { db, lifecycle } = runtime
  const everyMs = options.everyMs ?? 5000
  const started = Date.now()
  let pending = await pendingMigrations(db, sources)
  while (countPending(pending)) {
    if (lifecycle.stopping) return
    lifecycle.migrations = 'waiting'
    const count = countPending(pending)
    if (Date.now() - started >= options.waitMs) {
      throw new Error(
        `The database is missing ${count} of the migrations this start needs (${firstPending(pending)}${count > 1 ? `, and ${count - 1} more` : ''}) `
        + `after waiting ${Math.round(options.waitMs / 1000)} seconds. Start the admin container (it migrates, MIGRATE_ON_START) or run the migrations, then start this one again.`
      )
    }
    log.info(`waiting for the database to hold ${count} migration${count === 1 ? '' : 's'} (the admin container applies them)`)
    await new Promise(resolve => setTimeout(resolve, everyMs))
    pending = await pendingMigrations(db, sources)
  }
  lifecycle.migrations = 'applied'
}
