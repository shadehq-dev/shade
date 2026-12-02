import { openBreakerIn } from '../breaker.ts'
import { systemClock, type CoordinationClock } from '../coordination/leases.ts'
import { isModuleOn } from '../module-switch.ts'
import { isMaintenanceOn } from '../maintenance.ts'
import { BACKOFF_JITTER, backoffDelay } from '../backoff.ts'
import { metrics } from '../metrics.ts'
import type { QueuedJob, WorkQueue } from '../ports.ts'

/*
 * The queue consumer (decision 0013 points 12 and 15; plugin platform design §4.6): runs queued jobs on the worker
 * container role, claimed from the `queue` port, with retries and a last say for a job that runs out of them.
 *
 * - Each queue runs at most `concurrency` jobs at once in this process. A job has `timeoutMs`: its signal aborts then,
 *   and a handler that goes on past it counts as failed.
 * - A job that fails goes back to the queue after `backoffMs × 2^(attempt − 1)` (1, 2, 4, 8… times the backoff), up to
 *   `retries` times after the first try; past them its queue's `giveUp` runs, and the job is done. Where it gave up is
 *   shown where it belongs (a form delivery on the Form submissions screen), never in a list of its own.
 * - A job that meets an outside service's open breaker (decision 0018 point 13.8) is put back until the breaker's next
 *   try without counting a try (`postpone`), and its queue's `giveUp` does not run. After `QUEUE_POSTPONE_MAX_MS` of
 *   that, its tries count again, so a host gone for good still ends in `giveUp`.
 * - A handler that throws `QueueHandBack` leaves its job to another container (decision 0004 point 6.1): it goes back to
 *   its queue after the delay asked, its try not counted.
 * - Stopping (decision 0004 point 13.3) stops claiming and waits `stopWaitMs` for the jobs under way; a job not done by
 *   then has its signal aborted and is given back to its queue at once (`release`), its try not counted.
 * - A job claimed and never acked (its worker died) comes back after `QUEUE_VISIBILITY_MS`, so handlers are
 *   idempotent: the queue gives a job at least once. That claim counts as a try: a job claimed again past its last try
 *   (its handler stopped the worker each time) is given up without running.
 * - A job is acked only after `onSettled` recorded how it ended; one whose record failed comes back as its next try.
 * - It claims every `pollMs`, at once on `wake` (the outbox relay after it added jobs), and when a retry it put back
 *   comes due.
 * - Core's queues and plugins' jobs (decision 0007 point 8.4), each a queue of its own.
 */

/** A claimed job comes back to the queue after this long without an ack. Longer than any queue's `timeoutMs`. */
export const QUEUE_VISIBILITY_MS = 60_000
/** How often each queue is claimed from when nothing wakes it. */
export const QUEUE_POLL_MS = 5_000
/** How long `stop` waits for the jobs under way before giving them back, unless the options say otherwise. */
const QUEUE_STOP_WAIT_MS = 25_000
/** How long a job waits out open breakers without counting tries (decision 0018 point 13.8): a day. */
export const QUEUE_POSTPONE_MAX_MS = 24 * 60 * 60_000

/** How a queue runs (review kernel 16): what its definition says and the consumer reads, kept in one place. */
export interface QueueSettings {
  /** `<part>.<queue>`, such as `webhooks.deliver`. */
  name: string
  /** Jobs at once, in this process. */
  concurrency: number
  /** Tries after the first, before `giveUp`. */
  retries: number
  /** The first retry's wait; each next one waits twice as long, to an hour (`retryDelay`). */
  backoffMs: number
  /** How long one try may take. Below `QUEUE_VISIBILITY_MS`. */
  timeoutMs: number
  /**
   * The core feature it belongs to (decision 0003 point 20.5). While an admin has that module switched off its jobs are
   * not sent to the queue and not claimed: they wait, and run when the feature is on again.
   */
  feature?: string
}

export interface ConsumedQueue extends QueueSettings {
  /** Runs a job; throws for a failure worth trying again. */
  handle: (job: QueuedJob, signal: AbortSignal) => Promise<void>
  /**
   * Whether this process claims the queue's jobs now, asked before each claim: a queue only one worker runs, while it
   * holds a lease (the rebuild's, `kernel/rebuild-lease.ts`). Without it, every worker claims.
   */
  claimsHere?: () => Promise<boolean>
  /** A job past its retries, with its last error: recorded where it belongs. */
  giveUp: (job: QueuedJob, error: unknown) => Promise<void>
}

export interface QueueConsumerOptions {
  queue: WorkQueue
  /** This worker's id, the stream consumer's name. */
  consumer: string
  clock?: CoordinationClock
  /** The jitter of a retry's wait (`retryDelay`): `Math.random` in production; injected in tests. */
  random?: () => number
  pollMs?: number
  /** How long `stop` waits for the jobs under way before it gives them back (the shutdown's deadline less a margin). */
  stopWaitMs?: number
  /** After a job is done (delivered, or given up), with how it ended: the outbox marks it finished. */
  onSettled?: (job: QueuedJob, outcome: { gaveUp: boolean, attempts: number, error?: unknown }) => Promise<void>
  /** What went wrong outside a handler (claiming, acking, `giveUp`), for the error log. */
  onError: (queue: string, error: unknown) => void
}

/** The longest wait between a job's tries, before jitter: an hour. */
const QUEUE_BACKOFF_MAX_MS = 60 * 60_000

/** The wait before try `attempt + 1`: the queue's `backoffMs` doubling to an hour, with up to 20 % jitter (`backoffDelay`). */
export const retryDelay = (backoffMs: number, attempt: number, random: () => number = Math.random): number =>
  backoffDelay(attempt, random, { firstMs: backoffMs, maxMs: QUEUE_BACKOFF_MAX_MS, jitter: BACKOFF_JITTER })

/** The queues this process consumes: the only values the `queue` label of the job counter takes (decision 0018 point 11.4). */
const CONSUMED = new Set<string>()
const jobsTotal = metrics.counter({
  name: 'shade_queue_jobs_total',
  help: 'Queued jobs by queue and how a try ended: done, retried (back in the queue), postponed (an open breaker, not counted), gave_up (out of tries) or released (given back at a stop or left to another container, not counted).',
  labels: { queue: CONSUMED, outcome: ['done', 'retried', 'postponed', 'gave_up', 'released'] }
})

/** Why a try ended when its worker stopped: the job goes back to its queue, the try not counted. */
class QueueStopped extends Error {
  constructor() {
    super('Its worker stopped before it was done')
  }
}

/**
 * What a handler throws to leave its job to another container, without a failure (decision 0004 point 6.1): a
 * container whose image has an older version of the work, or work another container holds now. The job goes back to
 * its queue after `delayMs`, its try not counted, as often as it takes; its queue's `giveUp` never runs for it.
 */
export class QueueHandBack extends Error {
  readonly delayMs: number
  constructor(delayMs: number, message: string) {
    super(message)
    this.delayMs = delayMs
  }
}

/** Runs queued jobs (the plugin platform design §4.6). */
export class QueueConsumer {
  readonly #options: QueueConsumerOptions
  readonly #clock: CoordinationClock
  readonly #random: () => number
  readonly #queues = new Map<string, { queue: ConsumedQueue, running: Set<Promise<void>>, timer: unknown, retries: Set<unknown>, claiming: boolean, again: boolean }>()
  #stopped = false
  /** Aborted when `stop` stops waiting: the tries under way end and their jobs go back. */
  readonly #stopping = new AbortController()

  constructor(options: QueueConsumerOptions) {
    this.#options = options
    this.#clock = options.clock ?? systemClock
    this.#random = options.random ?? Math.random
  }

  /** Starts claiming and running the jobs of `queues` until `stop`. */
  start(queues: readonly ConsumedQueue[]): void {
    for (const queue of queues) {
      if (queue.timeoutMs >= QUEUE_VISIBILITY_MS) throw new Error(`The queue ${queue.name} gives a try longer than a claim lasts`)
      CONSUMED.add(queue.name)
      this.#queues.set(queue.name, { queue, running: new Set(), timer: undefined, retries: new Set(), claiming: false, again: false })
    }
    for (const name of this.#queues.keys()) void this.#claim(name)
  }

  /** Claims at once, instead of at the next poll: jobs were added. */
  wake(): void {
    for (const name of this.#queues.keys()) void this.#claim(name)
  }

  /**
   * Stops claiming and waits `stopWaitMs` for the jobs in progress (each within its timeout); those not done by then
   * have their signal aborted and go back to their queue at once, the try not counted (decision 0004 point 13.3).
   */
  async stop(): Promise<void> {
    this.#stopped = true
    for (const state of this.#queues.values()) {
      this.#clock.clearTimeout(state.timer)
      for (const timer of state.retries) this.#clock.clearTimeout(timer)
    }
    const running = () => [...this.#queues.values()].flatMap(state => [...state.running])
    if (running().length) {
      let timer: unknown
      const waited = new Promise<void>((resolve) => {
        timer = this.#clock.setTimeout(resolve, this.#options.stopWaitMs ?? QUEUE_STOP_WAIT_MS)
      })
      await Promise.race([(async () => {
        while (running().length) await Promise.allSettled(running())
      })(), waited])
      this.#clock.clearTimeout(timer)
    }
    // Also gives back at once a job a claim under way still hands out.
    this.#stopping.abort(new QueueStopped())
    while (running().length) await Promise.allSettled(running())
  }

  async #claim(name: string): Promise<void> {
    const state = this.#queues.get(name)!
    if (this.#stopped) return
    // One claim at a time per queue; a wake meanwhile claims again after it.
    if (state.claiming) {
      state.again = true
      return
    }
    state.claiming = true
    this.#clock.clearTimeout(state.timer)
    let full = false
    try {
      const free = state.queue.concurrency - state.running.size
      // A queue of a feature that is off waits (decision 0003 point 20.5), and every queue in maintenance (decision 0004 point 14
      // point 8): its jobs stay where they are.
      const paused = isMaintenanceOn() || (!!state.queue.feature && !isModuleOn(state.queue.feature))
      if (free > 0 && !paused && (await state.queue.claimsHere?.() ?? true)) {
        const jobs = await this.#options.queue.claim(name, this.#options.consumer, { max: free, visibilityMs: QUEUE_VISIBILITY_MS })
        full = jobs.length === free
        for (const job of jobs) {
          const running: Promise<void> = this.#run(state.queue, job).finally(() => {
            state.running.delete(running)
            // A free place: claim again rather than wait for the poll.
            if (full) void this.#claim(name)
          })
          state.running.add(running)
        }
      }
    } catch (error) {
      this.#options.onError(name, error)
    } finally {
      state.claiming = false
    }
    if (this.#stopped) return
    if (state.again) {
      state.again = false
      void this.#claim(name)
      return
    }
    state.timer = this.#clock.setTimeout(() => void this.#claim(name), this.#options.pollMs ?? QUEUE_POLL_MS)
  }

  async #run(queue: ConsumedQueue, job: QueuedJob): Promise<void> {
    // Claimed again past its last try: its tries stopped the worker (a claim that ran out counts as a try), so it is not
    // run again but given up.
    const failure = job.attempt > queue.retries + 1 ? { error: new Error('It stopped its worker on its last try') } : await this.#try(queue, job)
    try {
      if (failure?.error instanceof QueueStopped) {
        // Its worker stops (decision 0004 point 13.3): back to the queue at once for another worker, the try not counted.
        await this.#options.queue.release(queue.name, job)
        jobsTotal.inc({ queue: queue.name, outcome: 'released' })
        return
      }
      if (failure?.error instanceof QueueHandBack) {
        // Left to another container (decision 0004 point 6.1): back after its delay, the try not counted.
        const delay = Math.max(1_000, failure.error.delayMs)
        await this.#options.queue.release(queue.name, job, delay)
        jobsTotal.inc({ queue: queue.name, outcome: 'released' })
        this.#claimAfter(queue.name, delay)
        return
      }
      let gaveUp = false
      const open = failure === null ? null : openBreakerIn(failure.error)
      const now = this.#clock.now()
      if (failure === null) {
        // Done: recorded and acked below.
      } else if (open && (job.postponedSince === undefined || now - job.postponedSince < QUEUE_POSTPONE_MAX_MS)) {
        // An open breaker (decision 0018 point 13.8): back until its next try, the attempt not counted, nothing given up.
        const delay = Math.max(1_000, open.retryAt! - now)
        await this.#options.queue.postpone(queue.name, job, delay)
        jobsTotal.inc({ queue: queue.name, outcome: 'postponed' })
        this.#claimAfter(queue.name, delay)
        return
      } else if (job.attempt <= queue.retries) {
        const delay = retryDelay(queue.backoffMs, job.attempt, this.#random)
        await this.#options.queue.retry(queue.name, job, delay)
        jobsTotal.inc({ queue: queue.name, outcome: 'retried' })
        this.#claimAfter(queue.name, delay)
        return
      } else {
        try {
          await queue.giveUp(job, failure.error)
        } catch (error) {
          this.#options.onError(queue.name, error)
        }
        gaveUp = true
      }
      // Recorded first, acked after: a job whose record failed stays claimed and comes back as its next try once its
      // claim runs out, rather than being forgotten by the queue and sent again by the outbox an hour later.
      await this.#options.onSettled?.(job, gaveUp ? { gaveUp, attempts: job.attempt, error: failure!.error } : { gaveUp, attempts: job.attempt })
      await this.#options.queue.ack(queue.name, job.id)
      jobsTotal.inc({ queue: queue.name, outcome: gaveUp ? 'gave_up' : 'done' })
    } catch (error) {
      // Not acked: the job comes back after its claim runs out (`QUEUE_VISIBILITY_MS`) as its next try. One already
      // recorded finished is skipped then (the outbox's `consumedQueues`).
      this.#options.onError(queue.name, error)
    }
  }

  /** Claims again when a job put back comes due, not only at the next poll. */
  #claimAfter(name: string, delay: number): void {
    const state = this.#queues.get(name)!
    if (this.#stopped) return
    const timer = this.#clock.setTimeout(() => {
      state.retries.delete(timer)
      void this.#claim(name)
    }, delay)
    state.retries.add(timer)
  }

  /** One try within the queue's timeout: null when it went well, else its error. */
  async #try(queue: ConsumedQueue, job: QueuedJob): Promise<{ error: unknown } | null> {
    const controller = new AbortController()
    let timer: unknown
    const timeout = new Promise<never>((_, reject) => {
      timer = this.#clock.setTimeout(() => {
        const error = new Error(`It did not finish within ${queue.timeoutMs / 1000} seconds`)
        controller.abort(error)
        reject(error)
      }, queue.timeoutMs)
    })
    // The worker stopping: the signal aborts and the try ends at once, whatever the handler does.
    const stopping = this.#stopping.signal
    let onStop = () => {}
    const stopped = new Promise<never>((_, reject) => {
      onStop = () => {
        controller.abort(stopping.reason)
        reject(stopping.reason)
      }
      if (stopping.aborted) onStop()
      else stopping.addEventListener('abort', onStop, { once: true })
    })
    const running = Promise.resolve().then(() => queue.handle(job, controller.signal))
    // A handler that fails after its time is up, or after the stop, has already counted as failed.
    running.catch(() => {})
    try {
      await Promise.race([running, timeout, stopped])
      return null
    } catch (error) {
      return { error }
    } finally {
      this.#clock.clearTimeout(timer)
      stopping.removeEventListener('abort', onStop)
    }
  }
}
