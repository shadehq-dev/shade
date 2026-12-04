import type { Database } from '@shadestack/core/db'
import { isMaintenanceForced, isMaintenanceOn } from '@shadestack/core/installed'
import type { Runtime } from './runtime.ts'

/** How long the answers of the outside checks (Redis, Postgres) are kept, so a stream of probes costs one round. */
export const READINESS_KEPT_MS = 2000

export type CheckStatus = 'up' | 'down'

/**
 * What `GET /health` reports, by name and status only (decision 0004 point 13): never an address, a version or an error's text.
 * `started` is down while start-up goes on, `migrations` while the database misses some of the image's, `running` once
 * the container is stopping. `maintenance` says whether it is in maintenance mode and never makes it unready (decision
 * 0004 point 14.9): a proxy keeps routing visitors to SHADE's own 503. With `SHADE_MAINTENANCE=true` there is no database
 * or Redis to check, and those two are left out.
 */
export interface ReadinessChecks {
  redis?: CheckStatus
  database?: CheckStatus
  started: CheckStatus
  migrations: CheckStatus
  running: CheckStatus
  maintenance: 'on' | 'off'
}

export interface Readiness {
  ok: boolean
  checks: ReadinessChecks
}

/** Whether Postgres answers `select 1` within a second. */
export async function databaseAnswers(db: Database, timeoutMs = 1000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs)
  })
  try {
    return await Promise.race([db.$client`select 1`.then(() => true as const, () => false as const), late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The readiness check of a runtime: Redis and Postgres answers are kept for {@link READINESS_KEPT_MS} (one round of
 * checks for any number of probes), but not one asked during start-up, when Redis may not be connected yet: the first
 * probe after it asks again. The lifecycle's parts are read fresh, so a stop turns it down at once.
 */
export function readinessOf(runtime: Pick<Runtime, 'db' | 'redis' | 'lifecycle'>, now: () => number = Date.now): () => Promise<Readiness> {
  let kept: { at: number, starting: boolean, outside: Promise<Pick<ReadinessChecks, 'redis' | 'database'>> } | undefined
  const outside = () => {
    if (!kept || kept.starting || now() - kept.at >= READINESS_KEPT_MS) {
      const asked = Promise.all([runtime.redis.healthy().catch(() => false), databaseAnswers(runtime.db)])
        .then(([redis, database]) => ({ redis: redis ? 'up' : 'down', database: database ? 'up' : 'down' }) as const)
      kept = { at: now(), starting: runtime.lifecycle.starting, outside: asked }
    }
    return kept.outside
  }
  return async () => {
    const { starting, migrations, stopping } = runtime.lifecycle
    const statuses = {
      ...isMaintenanceForced() ? {} : await outside(),
      started: starting ? 'down' : 'up',
      migrations: migrations === 'applied' ? 'up' : 'down',
      running: stopping ? 'down' : 'up'
    } as const
    return { ok: Object.values(statuses).every(status => status === 'up'), checks: { ...statuses, maintenance: isMaintenanceOn() ? 'on' : 'off' } }
  }
}
