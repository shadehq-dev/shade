/** What server.ts starts, in order (each step its own module). */
export interface StartUpSteps {
  /** Start-up before serving (start.ts): the checks, migrations, the plugins (reading the server packages). */
  start: () => Promise<void>
  /** The container role's background work (worker.ts's `startRoleWork`), answering its stop. */
  startRoleWork: () => Promise<() => Promise<void>>
  /** Start-up is done: the requests are served. */
  started: () => void
  /** Follows restart requests made after `since` (restart.ts). */
  followRestarts: (since: Date) => Promise<void>
  /** True once the shutdown began (`lifecycle.stopping`). */
  stopping: () => boolean
  now?: () => Date
}

/**
 * Starts the container in order: start-up, the role's background work, then following restart requests. `done` ends
 * when it follows them, or at once when a stop came meanwhile (a failure then is the stop closing what start-up was
 * using, not a failure); `stopRoleWork` is the shutdown's.
 * - Restart requests are followed since before start-up read the server packages: one an admin asked for while this
 *   container was starting is for it too (it may have read the packages before the new one was installed).
 * - A stop while the background work is still starting waits for it to have started, then stops it, so it never keeps
 *   starting against closed connections; after a stop, nothing more starts.
 */
export function startUp(steps: StartUpSteps): { done: Promise<void>, stopRoleWork: () => Promise<void> } {
  const startedAt = steps.now?.() ?? new Date()
  let roleWork: Promise<() => Promise<void>> | undefined
  const done = (async () => {
    try {
      await steps.start()
      if (steps.stopping()) return
      roleWork = steps.startRoleWork()
      await roleWork
    } catch (error) {
      if (steps.stopping()) return
      throw error
    }
    if (steps.stopping()) return
    steps.started()
    await steps.followRestarts(startedAt)
  })()
  return {
    done,
    stopRoleWork: async () => {
      // Background work that failed to start has nothing to stop; start-up reports that failure.
      const stop = await roleWork?.catch(() => undefined)
      await stop?.()
    }
  }
}
