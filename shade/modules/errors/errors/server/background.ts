import type { ServiceContext } from '../../../../kernel/context.ts'
import { can, assertSignedIn } from '../../../../kernel/permissions.ts'
import type { Cache, Leases } from '../../../../kernel/ports.ts'
import type { BackgroundWorkStatus } from '../shared/errors.ts'
import { recordError } from './errors.ts'

/*
 * The worker's heartbeat (decision 0004 point 3, decision 0018; module platform design §4.1): each worker container
 * writes it every 10 seconds, and the admin shows a clear error on every screen when none came in for two minutes, so
 * a missing worker is never silent. There is no fallback: the `admin` container role never runs schedules itself.
 * The error log gets an entry for it once an hour, from one admin container (`reportMissingWorker`).
 *
 * The heartbeat is one cache key, `worker:heartbeat` (`shade:cache:worker:heartbeat` on Redis): the worker that wrote
 * last and when. It lives a day, so an admin still sees when the last one came in after the workers stopped.
 */

/** How often each worker writes its heartbeat. */
export const WORKER_HEARTBEAT_EVERY_MS = 10_000
/** The admin says background work is not running when no heartbeat came in for this long. */
export const WORKER_MISSING_AFTER_MS = 2 * 60_000
/** How long the heartbeat key lives (it is written every 10 seconds). */
export const WORKER_HEARTBEAT_TTL_MS = 86_400_000
/** The cache key every worker writes. */
export const WORKER_HEARTBEAT_KEY = 'worker:heartbeat'
/** What the admin and the error log say. */
export const WORKER_MISSING_MESSAGE = 'Background work is not running: no worker container answers'

export interface Heartbeat {
  worker: string
  at: number
}

/** Writes this worker's heartbeat (the worker container role, every `WORKER_HEARTBEAT_EVERY_MS`). */
export async function writeWorkerHeartbeat(cache: Cache, worker: string, now = Date.now()): Promise<void> {
  await cache.set(WORKER_HEARTBEAT_KEY, { worker, at: now } satisfies Heartbeat, WORKER_HEARTBEAT_TTL_MS)
}

/** The last heartbeat, or null when none came in for a day (or ever). The System status page shows it (decision 0018 point 11.8). */
export async function lastWorkerHeartbeat(cache: Cache): Promise<Heartbeat | null> {
  const value = await cache.get<Partial<Heartbeat>>(WORKER_HEARTBEAT_KEY)
  return value && typeof value.at === 'number' && typeof value.worker === 'string' ? { worker: value.worker, at: value.at } : null
}

/** Whether a worker wrote its heartbeat in the last two minutes: `restore --replace` refuses then (decision 0004 point 14.5). */
export async function workerHeartbeatFresh(cache: Cache, now = Date.now()): Promise<boolean> {
  const last = await lastWorkerHeartbeat(cache)
  return last !== null && now - last.at < WORKER_MISSING_AFTER_MS
}

/**
 * Whether background work runs, for the admin's error on every screen: any signed-in team member may ask; the
 * details (which worker, when) are for those who read the error log (admins). `here` is true on the `all` container
 * role, which runs background work in the same process: it never shows the error.
 */
export async function backgroundWorkStatus(ctx: ServiceContext, options: { here: boolean }, now = Date.now()): Promise<BackgroundWorkStatus> {
  assertSignedIn(ctx.actor)
  if (options.here) return { running: true }
  if (!ctx.cache) throw new Error('backgroundWorkStatus needs the cache port on the context')
  const last = await lastWorkerHeartbeat(ctx.cache)
  const running = last !== null && now - last.at < WORKER_MISSING_AFTER_MS
  const details = last && can(ctx.actor, 'errors.read') ? { lastSeenAt: new Date(last.at).toISOString(), worker: last.worker } : {}
  return { running, ...details }
}

/**
 * Records "background work is not running" in the error log (source `api`), at most once an hour across the admin
 * containers, while no heartbeat came in for two minutes. Called every minute by each `admin` container, with the
 * system's context; true when it recorded the entry.
 */
export async function reportMissingWorker(ctx: ServiceContext & { cache: Cache, leases: Leases }, holder: string, now = Date.now()): Promise<boolean> {
  const last = await lastWorkerHeartbeat(ctx.cache)
  if (last !== null && now - last.at < WORKER_MISSING_AFTER_MS) return false
  if (!await ctx.leases.once(`worker-missing:${Math.floor(now / 3_600_000)}`, 3_600_000, holder)) return false
  // One message, so the hourly entries are one group in the log, counted.
  const error = Object.assign(new Error(`${WORKER_MISSING_MESSAGE}. Start a container with SHADE_API_ROLE=worker (the deployment template has one).`), { name: 'NoWorker' })
  await recordError(ctx, { source: 'api', scope: 'background work', error }, new Date(now))
  return true
}
