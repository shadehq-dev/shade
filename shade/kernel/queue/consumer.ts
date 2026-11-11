import { systemClock, type CoordinationClock } from '../coordination/leases.ts'
import { isFeatureOn } from '../features.ts'
import { isMaintenanceOn } from '../maintenance.ts'
import { BACKOFF_JITTER, backoffDelay } from '../backoff.ts'
import { metrics } from '../metrics.ts'
import type { QueuedJob, WorkQueue } from '../ports.ts'

/*
 * The queue consumer (decision 0010 points 16 and 19; plugin platform design §4.6): runs queued jobs on the worker
 * container role, claimed from the `queue` port, with retries and a last say for a job that runs out of them.
 *
 * - Each queue runs at most `concurrency` jobs at once in this process. A job has `timeoutMs`: its signal aborts then,
 *   and a handler that goes on past it counts as failed.
 * - A job that fails goes back to the queue after `backoffMs × 2^(attempt − 1)` (1, 2, 4, 8… times the backoff), up to
 *   `retries` times after the first try; past them its queue's `giveUp` runs, and the job is done. Where it gave up is
 *   shown where it belongs (a form delivery on the Form submissions screen), never in a list of its own.
 * - A job claimed and never acked (its worker died) comes back after `QUEUE_VISIBILITY_MS`, so handlers are
 *   idempotent: the queue gives a job at least once.
 * - It claims every `pollMs`, at once on `wake` (the outbox relay after it added jobs), and when a retry it put back
 *   comes due.
 * - Core's queues only, for now: plugins get queues of their own with the first plugin that needs one
 *   (decision 0010 point 3).
 */

/** A claimed job comes back to the queue after this long without an ack. Longer than any queue's `timeoutMs`. */
export const QUEUE_VISIBILITY_MS = 60_000
/** How often each queue is claimed from when nothing wakes it. */
export const QUEUE_POLL_MS = 5_000

/** A queue the consumer runs. */
/** How a queue runs (review kernel 16): what its definition says and the consumer reads, kept in one place. */
export interface QueueSettings {
  /** `<part>.<queue>`, such as `forms.deliver`. */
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
   * The core feature it belongs to (decision 0032 point 5). While an admin has that feature switched off its jobs are
   * not sent to the queue and not claimed: they wait, and run when the feature is on again.
   */
  feature?: string
}

export interface ConsumedQueue extends QueueSettings {
  /** Runs a job; throws for a failure worth trying again. */
  handle: (job: QueuedJob, signal: AbortSignal) => Promise<void>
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
  /** After a job is done (delivered, or given up), with how it ended: the outbox marks it finished. */
  onSettled?: (job: QueuedJob, outcome: { gaveUp: boolean, attempts: number, error?: unknown }) => Promise<void>
  /** What went wrong outside a handler (claiming, acking, `giveUp`), for the error log. */
  onError: (queue: string, error: unknown) => void
}

/** The longest wait between a job's tries, before jitter: an hour. */
export const QUEUE_BACKOFF_MAX_MS = 60 * 60_000

/** The wait before try `attempt + 1`: the queue's `backoffMs` doubling to an hour, with up to 20 % jitter (`backoffDelay`). */
export const retryDelay = (backoffMs: number, attempt: number, random: () => number = Math.random): number =>
  backoffDelay(attempt, random, { firstMs: backoffMs, maxMs: QUEUE_BACKOFF_MAX_MS, jitter: BACKOFF_JITTER })

/** The queues this process consumes: the only values the `queue` label of the job counter takes (decision 0033 point 4). */
const CONSUMED = new Set<string>()
const jobsTotal = metrics.counter({
  name: 'shade_queue_jobs_total',
  help: 'Queued jobs by queue and how a try ended: done, retried (back in the queue) or gave_up (out of tries).',
  labels: { queue: CONSUMED, outcome: ['done', 'retried', 'gave_up'] }
})

/** Runs queued jobs (the plugin platform design §4.6). */
export class QueueConsumer {
  readonly #options: QueueConsumerOptions
  readonly #clock: CoordinationClock
  readonly #random: () => number
  readonly #queues = new Map<string, { queue: ConsumedQueue, running: Set<Promise<void>>, timer: unknown, retries: Set<unknown>, claiming: boolean, again: boolean }>()
  #stopped = false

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

  /** Stops claiming and waits for the jobs in progress (each within its timeout). */
  async stop(): Promise<void> {
    this.#stopped = true
    for (const state of this.#queues.values()) {
      this.#clock.clearTimeout(state.timer)
      for (const timer of state.retries) this.#clock.clearTimeout(timer)
    }
    while ([...this.#queues.values()].some(state => state.running.size)) {
      await Promise.allSettled([...this.#queues.values()].flatMap(state => [...state.running]))
    }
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
      // A queue of a feature that is off waits (decision 0032 point 5), and every queue in maintenance (decision 0041
      // point 8): its jobs stay where they are.
      const paused = isMaintenanceOn() || (!!state.queue.feature && !isFeatureOn(state.queue.feature))
      if (free > 0 && !paused) {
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
    const failure = await this.#try(queue, job)
    try {
      let gaveUp = false
      if (failure === null) {
        await this.#options.queue.ack(queue.name, job.id)
        jobsTotal.inc({ queue: queue.name, outcome: 'done' })
      } else if (job.attempt <= queue.retries) {
        const delay = retryDelay(queue.backoffMs, job.attempt, this.#random)
        await this.#options.queue.retry(queue.name, job, delay)
        jobsTotal.inc({ queue: queue.name, outcome: 'retried' })
        // Claimed again when it comes due, not only at the next poll.
        const state = this.#queues.get(queue.name)!
        if (!this.#stopped) {
          const timer = this.#clock.setTimeout(() => {
            state.retries.delete(timer)
            void this.#claim(queue.name)
          }, delay)
          state.retries.add(timer)
        }
        return
      } else {
        try {
          await queue.giveUp(job, failure.error)
        } catch (error) {
          this.#options.onError(queue.name, error)
        }
        await this.#options.queue.ack(queue.name, job.id)
        gaveUp = true
        jobsTotal.inc({ queue: queue.name, outcome: 'gave_up' })
      }
      await this.#options.onSettled?.(job, gaveUp ? { gaveUp, attempts: job.attempt, error: failure!.error } : { gaveUp, attempts: job.attempt })
    } catch (error) {
      // Not acked: the job comes back after its claim runs out, and is tried again then.
      this.#options.onError(queue.name, error)
    }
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
    const running = Promise.resolve().then(() => queue.handle(job, controller.signal))
    // A handler that fails after its time is up has already counted as failed.
    running.catch(() => {})
    try {
      await Promise.race([running, timeout])
      return null
    } catch (error) {
      return { error }
    } finally {
      this.#clock.clearTimeout(timer)
    }
  }
}
