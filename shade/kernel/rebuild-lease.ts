import type { Leases, RebuildTrigger } from './ports.ts'

/*
 * One worker builds what the entries' events ask for (decision 0014 point 6). Each worker's rebuild trigger debounces
 * in its own memory, and the event deliveries are shared out between the workers, so with two workers a burst of
 * changes would build once on each. The trigger that holds this lease is the one they reach: only its worker claims the
 * deliveries of the subscribers that ask for a rebuild (content-delivery's `rebuild-events.ts`, the path moves; their
 * queues' `claimsHere`).
 */

/** The lease's name in Redis, `<kind>:<name>` as the schedules' are. */
export const REBUILD_LEASE = 'rebuild:content-delivery'
/** How long the lease outlives its last renewal: another worker takes over this long after its holder stops answering. */
export const REBUILD_LEASE_TTL_MS = 30_000

export interface RebuildLeaseOptions {
  leases: Leases
  /** This process as a holder of leases (the worker's id). */
  holder: string
}

interface Keeper {
  buildsHere: () => Promise<boolean>
  release: () => void
}

/** Each trigger's lease, by the trigger. */
const keepers = new WeakMap<RebuildTrigger, Keeper>()

/**
 * Makes `trigger` take the rebuild lease when it is asked whether it builds, and keep it, renewed, until
 * `releaseRebuildLease`. A process that stops answering loses it `REBUILD_LEASE_TTL_MS` after its last renewal.
 */
export function keepRebuildLease(trigger: RebuildTrigger, options: RebuildLeaseOptions): void {
  const kept = new AbortController()
  let asking: Promise<boolean> | null = null
  const ask = async (): Promise<boolean> => {
    // Redis says who holds it, not the lease this process took: one that stopped renewing (a process that hung) may
    // have lost it without knowing. Another holder means nothing to take. A renewal that failed (Redis did not answer)
    // leaves the key ours until it runs out: this worker goes on claiming meanwhile rather than nobody, and takes it
    // again once it is free.
    const now = await options.leases.holderOf(REBUILD_LEASE)
    if (now) return now.holder === options.holder
    return !!await options.leases.hold(REBUILD_LEASE, REBUILD_LEASE_TTL_MS, options.holder, kept.signal)
  }
  keepers.set(trigger, {
    buildsHere: () => {
      if (kept.signal.aborted) return Promise.resolve(false)
      // One question at a time: the deliveries running together share it.
      asking ??= ask().finally(() => {
        asking = null
      })
      return asking
    },
    // Given back at once (the lease's release): another worker claims at its next poll instead of after the TTL.
    release: () => kept.abort()
  })
}

/**
 * Whether the rebuilds the entries' events ask for are built by `trigger`: always for a trigger without the lease
 * (tests, a thread's), else only while Redis says its process holds it (one read a claim), taking it when nobody
 * does. A lease that can't be read (Redis not answering) throws: the consumer claims nothing then, and asks again at its
 * next poll.
 */
export function buildsHere(trigger: RebuildTrigger): Promise<boolean> {
  return keepers.get(trigger)?.buildsHere() ?? Promise.resolve(true)
}

/** Gives the lease back as this process stops, after its last burst was built; it is not taken again. */
export function releaseRebuildLease(trigger: RebuildTrigger): void {
  keepers.get(trigger)?.release()
}
