/**
 * What `/health` says about this container besides its dependencies (decision 0004 point 13): whether start-up is still going
 * on, whether the database holds every migration of the image, and whether the container is stopping. Server.ts sets
 * `starting` before it listens; `start` sets `migrations`; the shutdown (bootstrap/shutdown.ts) sets `stopping`. A
 * runtime made without server.ts (tests) is ready.
 */
export interface Lifecycle {
  /** True from before the server listens until start-up and the role's background work have started. */
  starting: boolean
  /** `waiting` while the database misses migrations of this image (`waitForMigrations`). */
  migrations: 'applied' | 'waiting'
  /** True from the first SIGTERM or SIGINT: readiness answers 503 at once. */
  stopping: boolean
  /** True once the shutdown closed the listener, after the drain delay: new streams are refused from then on. */
  closed: boolean
}

/**
 * The header on SHADE's own "not ready" 503s: `starting` while start-up is still going on, `stopping` once the shutdown
 * began. A proxy may retry such an answer on another container for any method, because the request did no work (decision
 * 0004 point 13.4). Other 503s (maintenance, a busy server, an open breaker) never carry it.
 */
export const UNREADY_HEADER = 'X-Shade-Unready'

/** The value of {@link UNREADY_HEADER} for this container now, or null when it is neither starting nor stopping. */
export function unreadyOf(lifecycle: Pick<Lifecycle, 'starting' | 'stopping'>): 'starting' | 'stopping' | null {
  if (lifecycle.stopping) return 'stopping'
  return lifecycle.starting ? 'starting' : null
}

export function createLifecycle(): Lifecycle {
  return { starting: false, migrations: 'applied', stopping: false, closed: false }
}
