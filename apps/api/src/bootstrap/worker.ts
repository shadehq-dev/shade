import type { Runtime } from './runtime'

/*
 * The worker container role's background work (decision 0002 point 3, decision 0010 point 16): the scheduler, the
 * process supervisor, queue consumers, the relay of the queue outbox, plugins' health checks and the worker's
 * heartbeat. Runs on `worker` and `all` (`config.runsBackground`).
 *
 * Scaffold (plugin platform, Phase 3): the signature only. `server.ts` refuses `SHADE_API_ROLE=worker`, and schedules
 * still start from `runtime.startJobs()` on the admin container role.
 */

/** A worker's heartbeat key (`shade:worker:<id>`), and how long it lives. */
export const WORKER_HEARTBEAT_TTL_MS = 30_000
/** The admin shows "Background work is not running" when no heartbeat came for this long. */
export const WORKER_MISSING_AFTER_MS = 2 * 60_000

/** Starts the background work; resolves to a function that stops it gracefully. */
export async function startBackground(runtime: Runtime): Promise<() => Promise<void>> {
  void runtime
  // TODO(Dimitri): `Scheduler`, `ProcessSupervisor`, relay, health checks, heartbeat key; subscribe to `plugins` and
  // `restart` (plugin platform design §4.1, §4.4 lifecycle, §4.6).
  throw new Error('Not built yet: startBackground')
}
