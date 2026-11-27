import type { Lease, Leases, RebuildTrigger } from './ports.ts'

/*
 * One worker builds what the entries' events ask for (decision 0014 point 6). Each worker's rebuild trigger debounces
 * in its own memory, and the event deliveries are shared out between the workers, so with two workers a burst of
 * changes would build once on each. The trigger that holds this lease is the one they reach: only its worker claims the
 * deliveries of the subscribers that ask for a rebuild (content-delivery's `rebuild-events.ts`, the path moves; their
 * queues' `claimsHere`).
 */

/** The lease's name in Redis. */
export const REBUILD_LEASE = 'content-delivery.rebuild'
/** How long the lease outlives a holder that stopped answering: another worker takes over after this. */
export const REBUILD_LEASE_TTL_MS = 30_000

export interface RebuildLeaseOptions {
  leases: Leases
  /** This process as a holder of leases (the worker's id). */
  holder: string
}

/** Whether each trigger's container holds the lease, taking it when nobody does. */
const holders = new WeakMap<RebuildTrigger, () => Promise<boolean>>()

/**
 * Makes `trigger` take the rebuild lease when it is asked whether it builds, and keep it, renewed, while this process
 * runs. A process that stops answering loses it after `REBUILD_LEASE_TTL_MS`.
 */
export function keepRebuildLease(trigger: RebuildTrigger, options: RebuildLeaseOptions): void {
  const kept = new AbortController()
  let held: Lease | null = null
  let taking: Promise<boolean> | null = null
  holders.set(trigger, () => {
    if (held && !held.lost.aborted) return Promise.resolve(true)
    // One try at a time: the deliveries running together share it.
    taking ??= options.leases.hold(REBUILD_LEASE, REBUILD_LEASE_TTL_MS, options.holder, kept.signal)
      .then((lease) => {
        held = lease
        return !!lease
      })
      .finally(() => {
        taking = null
      })
    return taking
  })
}

/**
 * Whether the rebuilds the entries' events ask for are built by `trigger`: always for a trigger without the lease
 * (tests, a thread's), else only while its process holds it, taking it when nobody does. A lease that can't be read
 * (Redis not answering) throws: the consumer claims nothing then, and asks again at its next poll.
 */
export function buildsHere(trigger: RebuildTrigger): Promise<boolean> {
  return holders.get(trigger)?.() ?? Promise.resolve(true)
}
