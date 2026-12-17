import { rebuildFrontends } from './frontends.ts'
import { purgeAfterBurst } from './purge-targets.ts'
import type { RebuildTrigger } from '../../../../kernel/ports.ts'
import type { OutboundSeams } from '../../../../kernel/outbound.ts'
import { forModule, rootContext, type ServiceContext } from '../../../../kernel/context.ts'
import type { Database } from '../../../../kernel/db/index.ts'
import { SYSTEM_ACTOR_ID } from '../../../audit/audit/server/index.ts'
import { recordError } from '../../../errors/errors/server/index.ts'
import { rebuildTargets } from './rebuild.ts'
import { registerServicePortsFor } from '../../../../kernel/service-ports.ts'
import { keepRebuildLease, type RebuildLeaseOptions } from '../../../../kernel/rebuild-lease.ts'
import { deliveriesUnfinished } from '../../../../kernel/events/index.ts'
import { followPublicPaths } from '../../../content/paths/server/index.ts'
// What asks for a rebuild on the worker: the entries' events (decision 0014).
import './rebuild-events.ts'
import { log } from '../../../../kernel/log.ts'
import { isMaintenanceOn, onMaintenanceChange } from '../../../../kernel/maintenance.ts'
import { db } from './data.ts'

// The rebuild port is the kernel's (kernel/ports.ts); `createRebuildTrigger` implements it.
export type { RebuildTrigger }

export interface RebuildTriggerOptions {
  db: Database
  /**
   * The system's context a rebuild target runs with (made for its module): the API's, with a vault for the modules'
   * secret settings. Without it, `{ db }` and nothing else.
   */
  context?: () => ServiceContext
  /** Quiet period before firing. Default 30 000 ms. */
  debounceMs?: number
  /** A steady stream of requests still rebuilds this long after the first one. Default 120 000 ms. */
  maxWaitMs?: number
  /** Stand-ins for the network the frontends' webhooks go out on (tests): a resolver, a dial or the connection. */
  network?: OutboundSeams
  /** Where to report failures (a rebuild target that throws). Default the logger. */
  onError?: (error: unknown) => void
  /**
   * Whether work a build must wait for is still under way: by default, a delivery of `paths.addresses.moved` (the
   * website module's redirects for moved pages; decision 0014). Asked every `pendingPollMs` (default 1 000) before a
   * burst builds, for at most `maxWaitMs`.
   */
  pending?: () => Promise<boolean>
  pendingPollMs?: number
  /**
   * The rebuild lease (`kernel/rebuild-lease.ts`): with more than one worker, only the trigger that holds it hears the
   * entries' events, so a burst shared out between the workers builds once. Without it, this trigger hears them all.
   */
  lease?: RebuildLeaseOptions
}

/**
 * Creates the process-wide rebuild trigger. One instance per API process.
 *
 * Behaviour:
 * - **Debounce**: each `request` (re)starts a `debounceMs` timer and appends its reason (deduplicated)
 *   and actor to the pending burst. When the timer fires, the whole burst rebuilds **once**. Publishing ten pages in
 *   a minute = one rebuild.
 * - The wait is capped (`maxWaitMs`, 2 minutes after the first request of a burst) so a constant stream of
 *   edits still rebuilds.
 * - On fire: every other frontend's build hook (decision 0016), the caches it concerns queued for a purge (point
 *   11.1), then the rebuild target of every module that is on
 *   (the manifest's `rebuild`, decision 0012: the website module calls the site's own build hook and keeps its
 *   builds), each given the burst's reasons and the first editor who asked. A target's own requests for a rebuild
 *   (`requestRebuild`, the front door's rebuild port) are dropped, so rebuilds never loop.
 * - Only one rebuild in flight: a burst that completes while one is running waits for it, then fires (never two
 *   concurrent rebuilds).
 * - Never throws out of `request`; errors (a target that throws) go to `onError`, and the other targets still run.
 * - The timer must not keep the process alive (`timer.unref?.()`).
 * - In maintenance (decision 0004 point 14.2) no build hook is called: what was asked is kept, and asked once when this
 *   container leaves maintenance.
 * - Before a burst builds, it follows every address (`followPublicPaths`), so the build reads an address index that says
 *   what the sources say after every change the burst asked for (a language made public, a module switched, an
 *   unpublish); a failed follow goes to `onError` and the build goes on. Then it waits while a delivery of the path
 *   moves is under way (`pending`), at most `maxWaitMs`: a publish's redirects are written before the site builds
 *   (decision 0014).
 * - With `lease`, the entries' events reach only the worker that holds the rebuild lease (`kernel/rebuild-lease.ts`), so
 *   two workers don't each build part of a burst.
 */
/** The rebuild port a rebuild target's context carries: what it asks for is dropped, so rebuilds never loop (RS10f).
 * RS10f: the port is registered with the kernel, so the target's context gets the no-op one registered for it.
 */
const noRebuild: RebuildTrigger = { request: () => {}, flush: async () => {} }

export function createRebuildTrigger(options: RebuildTriggerOptions): RebuildTrigger {
  const handle = db(options)
  const debounceMs = options.debounceMs ?? 30_000
  const maxWaitMs = Math.max(debounceMs, options.maxWaitMs ?? 120_000)
  const onError = options.onError ?? ((error: unknown) => log.error('rebuild failed', { error }))
  const pending = options.pending ?? (() => deliveriesUnfinished({ db: handle }, ['paths.addresses.moved']))
  const pendingPollMs = options.pendingPollMs ?? 1_000

  /** Waits while what a build must follow is under way, at most `maxWaitMs`; a check that fails waits no longer. */
  async function untilSettled(): Promise<void> {
    const until = Date.now() + maxWaitMs
    while (Date.now() < until && await pending().catch(() => false)) await new Promise(resolve => setTimeout(resolve, pendingPollMs))
  }

  let reasons: string[] = []
  let actorId: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let firstAt = 0
  /** The rebuild in flight; the next burst waits for it. */
  let running: Promise<void> = Promise.resolve()

  /** The system's context, or the kernel's root context as the system (no files, no hooks) when there is none (decision 0010 point 16.2). */
  const systemContext = () => options.context?.() ?? rootContext(handle, 'rebuild')

  async function call(burst: string[], requestedById: string | null): Promise<void> {
    // Other frontends rebuild too (decision 0016); each call is kept in the build hooks' log, and a failure goes to the
    // error log too (decision 0018), in the words the frontend shows (a redirect says where to and what to do). A
    // database that fails here goes to `onError`, and the modules' targets still run.
    await rebuildFrontends(handle, { reasons: burst, requestedById }, options.network, async (name, error) => {
      await recordError(systemContext(), { source: 'api', scope: `rebuild: ${name}`.slice(0, 200), error: new Error(error) })
    }).catch(onError)
    // A purge is one more step of the burst (decision 0016 point 11.1): the caches in front of the API and of frontends
    // rendered on request are purged now; a site or frontend with a builder after its `succeeded` report. Queued, so
    // it never fails or holds up the rebuild.
    await purgeAfterBurst(systemContext()).catch(onError)
    for (const target of rebuildTargets()) {
      const ctx = systemContext()
      try {
        // A rebuild never asks for another: the target's context has the no-op port registered for it
        // (`requestRebuild` and the SDK's `ctx.rebuild` read it too), so a target that asks can't make the site
        // rebuild every burst forever.
        await target.run(forModule(registerServicePortsFor(ctx, { rebuild: noRebuild }), target.plugin), { reasons: burst, requestedById })
      } catch (error) {
        // A failed rebuild target (the website module's build hook) goes to the error log as the module's.
        await recordError(ctx, { source: `package:${target.plugin}`, plugin: target.plugin, scope: 'rebuild', error })
        onError(error)
      }
    }
  }

  function fire(): Promise<void> {
    if (timer) clearTimeout(timer)
    timer = undefined
    if (!reasons.length || isMaintenanceOn()) return running
    const burst = reasons
    const requestedById = actorId
    reasons = []
    actorId = null
    firstAt = 0
    running = running.then(async () => {
      await followPublicPaths(systemContext()).catch(onError)
      await untilSettled()
      await call(burst, requestedById)
    }).catch(onError)
    return running
  }

  // What was held in maintenance is asked for once it ends.
  onMaintenanceChange((on) => {
    if (!on && reasons.length) void fire()
  })

  const trigger: RebuildTrigger = {
    request(reason, requestedBy) {
      try {
        if (!reasons.includes(reason)) reasons.push(reason)
        // The system actor (CLI, jobs) is not a user row.
        actorId ??= requestedBy && requestedBy !== SYSTEM_ACTOR_ID ? requestedBy : null
        const now = Date.now()
        firstAt ||= now
        if (timer) clearTimeout(timer)
        // Debounced, but never later than `maxWaitMs` after the first request of the burst.
        timer = setTimeout(() => void fire(), Math.min(debounceMs, firstAt + maxWaitMs - now))
        timer.unref?.()
      } catch (error) {
        onError(error)
      }
    },
    flush: () => fire()
  }
  if (options.lease) keepRebuildLease(trigger, options.lease)
  return trigger
}
