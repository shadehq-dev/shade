import type { Database } from '@shadestack/core/db'
import type { Runtime } from './runtime.ts'

/** How long the answers of the outside checks (Redis, Postgres) are kept, so a stream of probes costs one round. */
export const READINESS_KEPT_MS = 2000

export type CheckStatus = 'up' | 'down'

/**
 * What `GET /health` reports, by name and status only (decision 0034): never an address, a version or an error's text.
 * `started` is down while start-up goes on, `migrations` while the database misses some of the image's, `running` once
 * the container is stopping.
 */
export interface ReadinessChecks {
  redis: CheckStatus
  database: CheckStatus
  started: CheckStatus
  migrations: CheckStatus
  running: CheckStatus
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
 * checks for any number of probes); the lifecycle's parts are read fresh, so a stop turns it down at once.
 */
export function readinessOf(runtime: Pick<Runtime, 'db' | 'redis' | 'lifecycle'>, now: () => number = Date.now): () => Promise<Readiness> {
  let kept: { at: number, outside: Promise<Pick<ReadinessChecks, 'redis' | 'database'>> } | undefined
  const outside = () => {
    if (!kept || now() - kept.at >= READINESS_KEPT_MS) {
      const asked = Promise.all([runtime.redis.healthy().catch(() => false), databaseAnswers(runtime.db)])
        .then(([redis, database]) => ({ redis: redis ? 'up' : 'down', database: database ? 'up' : 'down' }) as const)
      kept = { at: now(), outside: asked }
    }
    return kept.outside
  }
  return async () => {
    const { starting, migrations, stopping } = runtime.lifecycle
    const checks: ReadinessChecks = {
      ...await outside(),
      started: starting ? 'down' : 'up',
      migrations: migrations === 'applied' ? 'up' : 'down',
      running: stopping ? 'down' : 'up'
    }
    return { ok: Object.values(checks).every(status => status === 'up'), checks }
  }
}
