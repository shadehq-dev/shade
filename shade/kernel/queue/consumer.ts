import type { ServiceContext } from '../context'
import type { QueueParams } from '../plugins/capabilities'
import type { WorkQueue } from '../ports'

/*
 * The queue consumer (decision 0010 points 16 and 19): runs the queued jobs of plugins' queues on the worker container
 * role, as the plugin's own actor, with retries and dead letters in Postgres. Built with the queue's first user, with
 * the queue provider (`features/queue`, to be built).
 *
 * Scaffold (plugin platform, Phase 3): the types and the class's signatures. Nothing makes a consumer yet.
 */

/** A plugin's handler of one queue: the queue provider's feature part of the manifest (`queues`). */
export interface QueueHandler {
  handle: (ctx: ServiceContext, payload: unknown, signal: AbortSignal) => Promise<void>
}

/** A queue the consumer runs. */
export interface ConsumedQueue {
  /** `<plugin>.<queue>`. */
  name: string
  plugin: string
  params: QueueParams
  handler: QueueHandler
}

export interface QueueConsumerOptions {
  queue: WorkQueue
  /** This worker's id, the stream consumer's name. */
  consumer: string
  /** A context per job; the consumer makes it the plugin's own actor. */
  contextFactory: (queue: string) => ServiceContext
  /** Writes a job past its retries to `queue_dead_letters` (Postgres). */
  deadLetter: (queue: string, job: { id: string, payload: unknown, attempt: number, error: string }) => Promise<void>
  onError: (queue: string, error: unknown) => void
}

/** A claimed job comes back to the queue after this long without an ack. */
export const QUEUE_VISIBILITY_MS = 60_000

/** Runs plugins' queued jobs (the plugin platform design §4.6). */
export class QueueConsumer {
  readonly #options: QueueConsumerOptions

  constructor(options: QueueConsumerOptions) {
    this.#options = options
  }

  /** Starts claiming and running the jobs of `queues` until `stop`. */
  start(queues: readonly ConsumedQueue[]): void {
    void [this.#options, queues]
    // TODO(Dimitri): Claim, run as the plugin's own actor, retry with backoff, dead letters past `retries` (§4.6); built
    // with the queue's first user (plugin platform design §4.6).
    throw new Error('Not built yet: QueueConsumer.start')
  }

  /** Stops claiming and waits for the jobs in progress (graceful shutdown). */
  async stop(): Promise<void> {
    // TODO(Dimitri): Claim, run as the plugin's own actor, retry with backoff, dead letters past `retries` (§4.6); built
    // with the queue's first user (plugin platform design §4.6).
    throw new Error('Not built yet: QueueConsumer.stop')
  }
}
