import { and, eq, isNull, lt, or } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context'
import { announce } from '../../../kernel/coordination/follow'
import type { DbOrTx } from '../../../kernel/db'
import type { ConsumedQueue } from '../../../kernel/queue/consumer'
import type { QueuedJob, WorkQueue } from '../../../kernel/ports'
import { queueOutbox } from './queue.sql'

/*
 * Core's queues (decision 0010 point 19; plugin platform design §4.6): work done after a change commits, on the worker
 * container role, retried with backoff, and recorded where it belongs when it runs out of tries.
 *
 * - A part defines its queue once (`defineQueue`): its name, how many jobs at once, its tries and its handler, which
 *   runs as the system. A job is written with the change that asks for it (`enqueue`, in its transaction, into
 *   `queue_outbox`); after the commit, `announceJobs` wakes the worker's relay.
 * - The relay (`relayOutbox`, on the worker, woken by the `queue` channel and every 5 seconds) adds each new job to the
 *   queue (Redis) under its outbox id, so a job added twice runs once while the first is in flight, and marks it sent.
 *   A job sent but not done after `OUTBOX_RESEND_MS` is added again: Redis lost it (it keeps no data, decision 0003).
 * - The kernel's `QueueConsumer` runs them; a job done (delivered, or given up) leaves the outbox (`settleJob`).
 * - Losing Redis loses no job, and a job may run twice: handlers are idempotent.
 * - Core's queues only: plugins get theirs with the first plugin that needs one (Dimitri, 31 October 2026).
 */

/** A job sent to the queue but not done after this long is sent again. Past any queue's retries. */
export const OUTBOX_RESEND_MS = 60 * 60_000
/** How often the relay looks without being woken. */
export const OUTBOX_RELAY_EVERY_MS = 5_000
/** Jobs the relay sends per round. */
const RELAY_BATCH = 100

/** One of core's queues: its job's data is `T`. */
export interface QueueDefinition<T> {
  /** `<part>.<queue>`, such as `forms.deliver`. */
  name: string
  concurrency: number
  /** Tries after the first. */
  retries: number
  /** The first retry's wait; each next one twice as long. */
  backoffMs: number
  /** How long one try may take. */
  timeoutMs: number
  /** One try, as the system; throws to be tried again. `attempt` counts from 1; `last` on the last try. */
  handle: (ctx: ServiceContext, data: T, job: { attempt: number, last: boolean, signal: AbortSignal }) => Promise<void>
  /** Past its tries, with the last error: recorded where it belongs. */
  giveUp: (ctx: ServiceContext, data: T, error: unknown) => Promise<void>
}

const queues = new Map<string, QueueDefinition<never>>()

/** Defines one of core's queues (at import, by the part that owns it). */
export function defineQueue<T>(definition: QueueDefinition<T>): QueueDefinition<T> {
  if (queues.has(definition.name)) throw new Error(`The queue ${definition.name} is defined twice`)
  queues.set(definition.name, definition as QueueDefinition<never>)
  return definition
}

/** How a job travels: its outbox row's id and its data. */
interface JobPayload {
  outbox: string
  data: unknown
}

const payloadOf = (job: QueuedJob): JobPayload => job.payload as JobPayload

/**
 * Core's queues as the worker's consumer runs them, each job's handler in a context `contextFor` makes (the system's);
 * `backoffMs` instead of each queue's own first wait (tests: `QUEUE_RETRY_WAIT_MS`).
 */
export function consumedQueues(contextFor: (queue: string) => ServiceContext, options: { backoffMs?: number | undefined } = {}): ConsumedQueue[] {
  return [...queues.values()].map(definition => ({
    name: definition.name,
    concurrency: definition.concurrency,
    retries: definition.retries,
    backoffMs: options.backoffMs ?? definition.backoffMs,
    timeoutMs: definition.timeoutMs,
    handle: (job, signal) => definition.handle(contextFor(definition.name), payloadOf(job).data as never, { attempt: job.attempt, last: job.attempt > definition.retries, signal }),
    giveUp: (job, error) => definition.giveUp(contextFor(definition.name), payloadOf(job).data as never, error)
  }))
}

/**
 * Writes a job of `queue` with `data`, in the transaction of the change that asks for it (`tx`): it exists exactly
 * when the change commits. Call `announceJobs` after the commit, so the worker sends it at once.
 */
export async function enqueue<T>(tx: DbOrTx, queue: QueueDefinition<T>, data: T): Promise<string> {
  const [row] = await tx.insert(queueOutbox).values({ queue: queue.name, payload: data as object }).returning({ id: queueOutbox.id })
  return row!.id
}

/** Wakes the worker's relay after a commit that wrote jobs; without Redis, its 5-second look finds them. */
export function announceJobs(ctx: Pick<ServiceContext, 'messages'>): void {
  announce(ctx, 'queue', 'outbox')
}

/**
 * Sends the outbox's new jobs to the queue, and the sent ones not done after `OUTBOX_RESEND_MS` again, each under its
 * outbox id (one job while it is in flight), then marks them sent. How many it sent.
 */
export async function relayOutbox(db: DbOrTx, queue: WorkQueue, now = new Date()): Promise<number> {
  const due = or(isNull(queueOutbox.sentAt), lt(queueOutbox.sentAt, new Date(now.getTime() - OUTBOX_RESEND_MS)))
  const rows = await db.select().from(queueOutbox).where(due).orderBy(queueOutbox.createdAt).limit(RELAY_BATCH)
  for (const row of rows) {
    await queue.add(row.queue, { outbox: row.id, data: row.payload } satisfies JobPayload, { dedupeKey: row.id })
    // Only if no other relay marked it meanwhile; added twice, the dedupe key ran it once anyway.
    await db.update(queueOutbox).set({ sentAt: now }).where(and(eq(queueOutbox.id, row.id), row.sentAt ? eq(queueOutbox.sentAt, row.sentAt) : isNull(queueOutbox.sentAt)))
  }
  return rows.length
}

/** A job done (delivered, or given up): it leaves the outbox. */
export async function settleJob(db: DbOrTx, job: QueuedJob): Promise<void> {
  const { outbox } = payloadOf(job)
  if (typeof outbox === 'string') await db.delete(queueOutbox).where(eq(queueOutbox.id, outbox))
}

/**
 * Runs the outbox's jobs now, in this process, one try each as try `attempt` (tests; the worker runs them for real): a
 * job done, or failed on its last try (given up), leaves the outbox; one that failed with tries left stays. What it
 * ran, by queue, in order.
 */
export async function runQueuedJobs(ctx: ServiceContext, attempt = 1): Promise<string[]> {
  const ran: string[] = []
  for (const row of await ctx.db.select().from(queueOutbox).orderBy(queueOutbox.createdAt)) {
    const definition = queues.get(row.queue)
    if (!definition) continue
    ran.push(row.queue)
    const last = attempt > definition.retries
    try {
      await definition.handle(ctx, row.payload as never, { attempt, last, signal: new AbortController().signal })
    } catch (error) {
      if (!last) continue
      await definition.giveUp(ctx, row.payload as never, error)
    }
    await ctx.db.delete(queueOutbox).where(eq(queueOutbox.id, row.id))
  }
  return ran
}
