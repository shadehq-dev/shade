/**
 * What `/health` says about this container besides its dependencies (decision 0002 point 15): whether start-up is still going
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
}

export function createLifecycle(): Lifecycle {
  return { starting: false, migrations: 'applied', stopping: false }
}
