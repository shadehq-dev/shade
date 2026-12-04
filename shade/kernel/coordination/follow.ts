import type { Messages, ShadeChannel, ShadeMessage } from '../ports.ts'
import { systemClock, type CoordinationClock } from './leases.ts'

/*
 * Messages replacing polling (decision 0007 point 3; module platform design §4.7). A container that changes something
 * other containers keep in memory (the module switch, custom roles, the untrusted modules, the Site URL, a restart
 * request) commits it to Postgres and then announces it on a channel; every container following that channel re-reads
 * from Postgres at once. A message only says "re-read": Postgres stays the truth, so a forged message can at most
 * cause a re-read.
 *
 * Nothing depends on a message arriving. Every follower also re-reads every 60 seconds (`SAFETY_REREAD_MS`), so a lost
 * message only delays a change, and re-reads at once when the connection to Redis comes back (`onReconnect`), since
 * it may have missed messages while it was down.
 */

/** How often a follower re-reads, message or not: the longest a lost message delays a change. */
export const SAFETY_REREAD_MS = 60_000

/** Why a follower re-reads. */
export type RereadCause
  = | { by: 'message', channel: ShadeChannel, message: ShadeMessage }
    | { by: 'reconnect' }
    | { by: 'safety' }
    | { by: 'subscribed' }

export interface FollowOptions {
  messages: Messages
  /** The channels whose messages make it re-read. */
  channels: readonly ShadeChannel[]
  /** Reads the truth again from Postgres. Never runs twice at once: what comes in meanwhile makes one more run. */
  reread: (cause: RereadCause) => Promise<void>
  /** Runs the safety re-read's timer (tests: `manualClock`). */
  clock?: CoordinationClock
  /** Default `SAFETY_REREAD_MS`. */
  safetyMs?: number
  /** A re-read or a subscription that failed; the next message or safety re-read tries again. */
  onError?: (error: unknown) => void
}

export interface Follower {
  /** Settles once every channel is subscribed (or a subscription failed: the safety re-read tries it again). */
  readonly ready: Promise<void>
  /** Re-reads now, after the run going on if there is one. */
  reread(cause: RereadCause): Promise<void>
  /** Stops the timer and unsubscribes. */
  stop(): Promise<void>
}

/** A container following `channels`: re-reads on their messages, after a reconnect and every `safetyMs`. */
export function follow(options: FollowOptions): Follower {
  const clock = options.clock ?? systemClock
  const safetyMs = options.safetyMs ?? SAFETY_REREAD_MS
  const onError = options.onError ?? (() => {})
  let stopped = false
  let running: Promise<void> | undefined
  let queued: Promise<void> | undefined

  const run = (cause: RereadCause): Promise<void> => {
    const done: Promise<void> = Promise.resolve()
      .then(() => options.reread(cause))
      .catch(onError)
      .then(() => {
        if (running === done) running = undefined
      })
    running = done
    return done
  }
  /** One run at a time; whatever comes in during a run makes one more run after it, never more. */
  const reread = (cause: RereadCause): Promise<void> => {
    if (stopped) return Promise.resolve()
    if (queued) return queued
    if (!running) return run(cause)
    const next = running.then(() => {
      queued = undefined
      return stopped ? undefined : run(cause)
    })
    queued = next
    return next
  }

  const subscribed = new Map<ShadeChannel, () => Promise<void>>()
  /** Subscribes to the channels not subscribed yet. True when one was added. */
  async function subscribe(): Promise<boolean> {
    let added = false
    for (const channel of options.channels) {
      if (stopped || subscribed.has(channel)) continue
      try {
        const unsubscribe = await options.messages.subscribe(
          channel,
          message => void reread({ by: 'message', channel, message }),
          () => void reread({ by: 'reconnect' })
        )
        if (stopped) {
          await unsubscribe()
          continue
        }
        subscribed.set(channel, unsubscribe)
        added = true
      } catch (error) {
        onError(error)
      }
    }
    return added
  }

  let timer: unknown
  const schedule = () => {
    timer = clock.setTimeout(() => {
      if (stopped) return
      // A subscription that failed is tried again; the re-read covers what it missed meanwhile.
      void subscribe().finally(() => reread({ by: 'safety' }))
      schedule()
    }, safetyMs)
  }
  schedule()

  // Whatever changed between the caller's own read and the subscription is read once more.
  const ready = subscribe().then(added => (added ? reread({ by: 'subscribed' }) : undefined))

  return {
    ready,
    reread,
    async stop() {
      stopped = true
      clock.clearTimeout(timer)
      const unsubscribes = [...subscribed.values()]
      subscribed.clear()
      await Promise.all(unsubscribes.map(unsubscribe => unsubscribe().catch(onError)))
    }
  }
}

/**
 * Tells the other containers that something they keep in memory changed, after the change committed (decision 0007
 * point 3). Fire and forget: the change is in Postgres, so a message that cannot be sent (Redis down) never fails or
 * slows the change; every container re-reads within `SAFETY_REREAD_MS` anyway, and at once when Redis comes back. The
 * Redis driver logs the outage itself. Without the messages port (tests, scripts) it does nothing.
 */
export function announce(ctx: { messages?: Messages | undefined }, channel: ShadeChannel, kind: string): void {
  let messages: Messages | undefined
  try {
    messages = ctx.messages
  } catch {
    // A context whose ports cannot be made (a misconfigured Redis): nothing to tell.
    return
  }
  messages?.publish(channel, { kind }).catch(() => {})
}
