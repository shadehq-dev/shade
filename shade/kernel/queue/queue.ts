import { openBreakerIn } from '../breaker.ts'
import { createRegistry } from '../registry.ts'
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { closeStep, openStep, type ServiceContext } from '../context.ts'
import { currentRequestId, newRequestId, runWithRequestId, withRequestId } from '../log-context.ts'
import { currentTraceParent, span } from '../trace.ts'
import { announce } from '../coordination/follow.ts'
import { isPartOn } from '../module-switch.ts'
import { isInstalledModuleOn } from '../modules/switch.ts'
import type { DbOrTx } from '../db/index.ts'
import { QueueHandBack, type ConsumedQueue, type QueueSettings } from './consumer.ts'
import type { QueuedJob, WorkQueue } from '../ports.ts'
import { queueOutbox } from './queue.sql.ts'
import { kernelData } from '../data/module-data.ts'

/*
 * Core's queues (decision 0013 point 15; module platform design §4.6): work done after a change commits, on the worker
 * container role, retried with backoff, and recorded where it belongs when it runs out of tries.
 *
 * - A part defines its queue once (`defineQueue`): its name, how many jobs at once, its tries and its handler, which
 *   runs as the system. A job is written with the change that asks for it (`enqueue`, in its transaction, into
 *   `queue_outbox`); after the commit, `announceJobs` wakes the worker's relay.
 * - Later work (decision 0007 point 8): a job may wait until `runAt`, in Postgres, and Redis only ever holds what is due. A job
 *   with a `key` is the only one waiting with that key in its queue: the same key again replaces it (a moved reminder),
 *   and `cancelJob` takes it back. A job already sent that was replaced or taken back is skipped at its next try.
 * - The relay (`relayOutbox`, on the worker, woken by the `queue` channel and every 5 seconds) marks each job that is
 *   due sent, then adds it to the queue (Redis) under its outbox id, so a job added twice runs once while the first is
 *   in flight. Redis keeps no data (decision 0007): when it no longer holds the dedupe key of a queue's oldest job in
 *   flight, it restarted, and that queue's jobs sent and not done are added again at once (`lostQueues`). Any job sent
 *   but not done after `OUTBOX_RESEND_MS` is added again too, in case Redis lost it otherwise; one still in flight
 *   holds its dedupe key, so either adds nothing. It sends only the jobs of
 *   queues defined in this process; a module's jobs go when it is uninstalled (`module-jobs.ts`).
 * - The kernel's `QueueConsumer` runs them; each try first checks that the job's row still waits (`stillWaiting`). A job
 *   done or given up is marked finished with its data cleared (`settleJob`), and kept for its retention period, 7 days
 *   by default (the retention kind `queue-jobs`, registered by the operations module: `modules/operations/queue/server/kept-data.ts`).
 * - Losing Redis loses no job, and a job may run twice: handlers are idempotent.
 * - A queue can belong to a core feature (`feature`, decision 0003 point 20.5). While an admin has it switched off, its jobs
 *   are neither sent nor claimed: they wait (never dropped) and run when the feature is on again.
 * - Modules' jobs are queues too, `package:<module>:<job>` (`module-jobs.ts`, decision 0007 point 8.4). While its module is
 *   off (`plugin`), a queue's jobs wait as a switched-off feature's do, never given up (decision 0014 point 5).
 */

/**
 * A job sent to the queue but not done after this long is sent again, in case Redis lost it without restarting (a
 * restart is noticed at once: `lostQueues`). A job still in flight
 * (retried or postponed, however long) holds its dedupe key, so the queue keeps it as one job.
 */
export const OUTBOX_RESEND_MS = 60 * 60_000
/** How often the relay looks without being woken. */
export const OUTBOX_RELAY_EVERY_MS = 5_000
/** Jobs the relay sends per round (it goes round again while a round is full). */
const RELAY_BATCH = 100

/** One of core's queues: its job's data is `T`. */
export interface QueueDefinition<T> extends QueueSettings {
  /** One try, as the system; throws to be tried again. `attempt` counts from 1; `last` on the last try. */
  handle: (ctx: ServiceContext, data: T, job: { attempt: number, last: boolean, signal: AbortSignal }) => Promise<void>
  /** Past its tries, with the last error: recorded where it belongs. */
  giveUp: (ctx: ServiceContext, data: T, error: unknown) => Promise<void>
  /** The module whose queue it is: while that module is off its jobs wait, neither sent nor run (decision 0014 point 5). */
  plugin?: string
  /** Whether this process claims its jobs now (the consumer's `claimsHere`), asked with the system's context. */
  claimsHere?: (ctx: ServiceContext) => Promise<boolean>
}

/** Whether a queue's jobs may go now: its feature and its module, if it has one, are on. */
const mayRun = (definition: { feature?: string | undefined, plugin?: string | undefined }) =>
  (!definition.feature || isPartOn(definition.feature)) && (!definition.plugin || isInstalledModuleOn(definition.plugin))

const queues = createRegistry<QueueDefinition<never>>('queue', 'refuse')

/** Defines one of core's queues (at import, by the part that owns it), or a module's job (`module-jobs.ts`). */
export function defineQueue<T>(definition: QueueDefinition<T>): QueueDefinition<T> {
  queues.register(definition.name, definition as QueueDefinition<never>)
  return definition
}

/** Forgets a queue: a module's job, when the catalog loads again. */
export function unregisterQueue(name: string): void {
  queues.unregister(name)
}

/** How a job travels: its outbox row's id, its data and the request that asked for it (decision 0018 point 11.1; it crosses processes here). */
interface JobPayload {
  outbox: string
  data: unknown
  causedBy?: string | null
  traceParent?: string | null
}

const payloadOf = (job: QueuedJob): JobPayload => job.payload as JobPayload

/**
 * Runs a job under the request id that queued it, else under one of its own (decision 0018 point 11.1), in a span of its
 * own that links to the span that queued it (point 3): a trace of its own, as the work may run long after the request.
 */
function inRequestOf<T>(job: QueuedJob, step: 'job' | 'job give-up', work: (requestId: string) => Promise<T>): Promise<T> {
  const { causedBy, traceParent } = payloadOf(job)
  return inJobOf(job.queue, step, causedBy, traceParent, job.attempt, work)
}

function inJobOf<T>(queue: string, step: string, causedBy: string | null | undefined, traceParent: string | null | undefined, attempt: number, work: (requestId: string) => Promise<T>): Promise<T> {
  const id = causedBy ?? newRequestId()
  return runWithRequestId(id, () => span(`${step} ${queue}`, { queue, attempt }, () => work(id), { root: true, kind: 'consumer', links: traceParent ? [traceParent] : [] }))
}

/**
 * Core's queues as the worker's consumer runs them, each job's handler in a context `contextFor` makes (the system's);
 * `backoffMs` instead of each queue's own first wait (tests: `QUEUE_RETRY_WAIT_MS`).
 */
export function consumedQueues(contextFor: (queue: string) => ServiceContext, options: { backoffMs?: number | undefined } = {}): ConsumedQueue[] {
  return [...queues.values()].map(({ claimsHere, ...definition }) => ({
    name: definition.name,
    ...(claimsHere ? { claimsHere: () => claimsHere(contextFor(definition.name)) } : {}),
    concurrency: definition.concurrency,
    retries: definition.retries,
    backoffMs: options.backoffMs ?? definition.backoffMs,
    timeoutMs: definition.timeoutMs,
    ...(definition.feature ? { feature: definition.feature } : {}),
    handle: async (job, signal) => {
      // Each try is a step of its own (decision 0019 point 8.3): what it reads once, the next try reads again.
      // Closed when it ends: work it left running reads every time.
      const ctx = openStep(contextFor(definition.name))
      try {
        if (!await stillWaiting(kernelData.db(ctx), job)) return
        await inRequestOf(job, 'job', id => definition.handle(withRequestId(ctx, id), payloadOf(job).data as never, { attempt: job.attempt, last: job.attempt > definition.retries, signal }))
      } finally {
        closeStep(ctx)
      }
    },
    giveUp: async (job, error) => {
      const ctx = openStep(contextFor(definition.name))
      try {
        if (!await stillWaiting(kernelData.db(ctx), job)) return
        await inRequestOf(job, 'job give-up', id => definition.giveUp(withRequestId(ctx, id), payloadOf(job).data as never, error))
      } finally {
        closeStep(ctx)
      }
    }
  }))
}

/**
 * Whether a job's outbox row still waits for it: not taken back (`cancelJob`), replaced by a job with its key
 * (`enqueue`) or already finished (recorded, then not acked). Otherwise the copy in the queue is skipped: acked as done,
 * its row left as it is.
 */
async function stillWaiting(db: DbOrTx, job: QueuedJob): Promise<boolean> {
  const { outbox } = payloadOf(job)
  if (typeof outbox !== 'string') return true
  const [row] = await db.select({ id: queueOutbox.id }).from(queueOutbox).where(and(eq(queueOutbox.id, outbox), isNull(queueOutbox.finishedAt))).limit(1)
  return !!row
}

/** When a job runs and what it replaces (decision 0007 point 8). */
export interface EnqueueOptions {
  /** Not before then; now when left out or past. */
  runAt?: Date
  /** One waiting job per key in its queue: a job with the same key, not finished, is replaced (its data and time). */
  key?: string
  /** The event it delivers (decision 0014): the job is that delivery's record (`queue_outbox.event_id`). */
  eventId?: string
}

/** The waiting jobs with a key: the partial unique index `enqueue` replaces on. */
const waitingWithKey = sql`${queueOutbox.finishedAt} is null and ${queueOutbox.key} is not null`

/**
 * Writes a job of `queue` with `data`, in the transaction of the change that asks for it (`tx`): it exists exactly
 * when the change commits. With `runAt` it waits until then; with `key` it replaces the job waiting under that key,
 * which runs again from the start (a job already sent for it has its row finished as `replaced`, so it ends apart from
 * the new one: its next try is skipped, though a try running now still ends, so handlers check their record).
 * Call `announceJobs` after the commit, so the worker sends a job that is due at once. Its outbox id.
 */
export async function enqueue<T>(tx: DbOrTx, queue: QueueDefinition<T>, data: T, options: EnqueueOptions = {}): Promise<string> {
  tx = kernelData.db({ db: tx })
  // The request that asks (the async context; a schedule run has an id of its own) travels with the job (decision 0018 point 11.1).
  const values = { queue: queue.name, payload: data as object, runAt: options.runAt ?? new Date(), key: options.key ?? null, causedBy: currentRequestId() ?? null, traceParent: currentTraceParent() ?? null, eventId: options.eventId ?? null }
  if (options.key === undefined) {
    const [row] = await tx.insert(queueOutbox).values(values).returning({ id: queueOutbox.id })
    return row!.id
  }
  const [id] = await enqueueMany(tx, queue, [{ data, key: options.key, ...(options.runAt ? { runAt: options.runAt } : {}), ...(options.eventId ? { eventId: options.eventId } : {}) }])
  return id!
}

/** One of the jobs `enqueueMany` writes: its data under its own key. */
export interface KeyedJob<T> {
  data: T
  key: string
  runAt?: Date
  eventId?: string
}

/**
 * Writes several jobs of `queue`, each under its own key, as `enqueue` writes one (a job waiting under a key is replaced),
 * in two statements however many (read and publish speed RP4: an event's deliveries, written together when an
 * operation emits many). Their outbox ids, in the order given. The keys must differ.
 */
export async function enqueueMany<T>(tx: DbOrTx, queue: QueueDefinition<T>, jobs: readonly KeyedJob<T>[]): Promise<string[]> {
  tx = kernelData.db({ db: tx })
  if (!jobs.length) return []
  if (new Set(jobs.map(job => job.key)).size !== jobs.length) throw new Error(`Jobs of ${queue.name} enqueued together need keys of their own`)
  // The request that asks (the async context; a schedule run has an id of its own) travels with the job (decision 0018 point 11.1).
  const causedBy = currentRequestId() ?? null
  const traceParent = currentTraceParent() ?? null
  const now = new Date()
  const ids = new Map<string, string>()
  let rest = jobs.map(job => ({ queue: queue.name, payload: job.data as object, runAt: job.runAt ?? now, key: job.key, causedBy, traceParent, eventId: job.eventId ?? null }))
  // Twice at most: the relay may mark a waiting job sent between the two statements. The second time it can't: the
  // job waiting is then this one, not committed yet.
  for (let round = 0; round < 2 && rest.length; round++) {
    const keys = rest.map(row => row.key)
    // A job of the key already sent may still be running: its row is finished as replaced, so the new job gets a row
    // of its own, which that job's ending (`finish`) can't mark done (state machines audit, S1), and its copy in the
    // queue is skipped at its next try (`stillWaiting`).
    await tx.update(queueOutbox).set({ finishedAt: new Date(), outcome: 'replaced', payload: {} })
      .where(and(eq(queueOutbox.queue, queue.name), inArray(queueOutbox.key, keys), isNull(queueOutbox.finishedAt), isNotNull(queueOutbox.sentAt)))
    // Only a job not sent yet takes the new data; a sent one keeps the data it was sent with.
    const written = await tx.insert(queueOutbox).values(rest)
      .onConflictDoUpdate({
        target: [queueOutbox.queue, queueOutbox.key],
        targetWhere: waitingWithKey,
        set: { payload: sql`excluded.payload`, runAt: sql`excluded.run_at`, causedBy: sql`excluded.caused_by`, traceParent: sql`excluded.trace_parent` },
        setWhere: isNull(queueOutbox.sentAt)
      })
      .returning({ id: queueOutbox.id, key: queueOutbox.key })
    for (const row of written) ids.set(row.key!, row.id)
    rest = rest.filter(row => !ids.has(row.key))
  }
  if (rest.length) throw new Error(`The job "${rest[0]!.key}" of ${queue.name} was sent again while it was being replaced`)
  return jobs.map(job => ids.get(job.key)!)
}

/**
 * Takes back the job waiting under `key` in `queue` (decision 0007 point 8); whether there was one. One already sent is taken
 * back too: its copy in the queue is skipped at its next try (`stillWaiting`), though a try running now still ends.
 * One that ran stays finished.
 */
export async function cancelJob(tx: DbOrTx, queue: { name: string }, key: string): Promise<boolean> {
  tx = kernelData.db({ db: tx })
  const removed = await tx.delete(queueOutbox)
    .where(and(eq(queueOutbox.queue, queue.name), eq(queueOutbox.key, key), isNull(queueOutbox.finishedAt)))
    .returning({ id: queueOutbox.id })
  return removed.length > 0
}

/**
 * Marks the jobs of `queue` under `key` that gave up as `retried`: an admin tried their work again (a failed
 * background data migration's Retry), so they no longer count against their feature's or module's health. How many.
 */
export async function markJobsRetried(tx: DbOrTx, queue: { name: string }, key: string): Promise<number> {
  tx = kernelData.db({ db: tx })
  const marked = await tx.update(queueOutbox).set({ outcome: 'retried' })
    .where(and(eq(queueOutbox.queue, queue.name), eq(queueOutbox.key, key), eq(queueOutbox.outcome, 'gave-up')))
    .returning({ id: queueOutbox.id })
  return marked.length
}

/** Whether a job of `queue` under `key` has not finished: waiting, sent or running. */
export async function jobUnfinished(tx: DbOrTx, queue: { name: string }, key: string): Promise<boolean> {
  tx = kernelData.db({ db: tx })
  const [row] = await tx.select({ id: queueOutbox.id }).from(queueOutbox)
    .where(and(eq(queueOutbox.queue, queue.name), eq(queueOutbox.key, key), isNull(queueOutbox.finishedAt))).limit(1)
  return !!row
}

/** The data of `queue`'s jobs not finished yet (waiting or running), oldest first: what a screen shows of work under way. */
export async function unfinishedJobs<T>(tx: DbOrTx, queue: QueueDefinition<T>): Promise<T[]> {
  tx = kernelData.db({ db: tx })
  const rows = await tx.select({ payload: queueOutbox.payload }).from(queueOutbox)
    .where(and(eq(queueOutbox.queue, queue.name), isNull(queueOutbox.finishedAt))).orderBy(queueOutbox.createdAt)
  return rows.map(row => row.payload as T)
}

/** Wakes the worker's relay after a commit that wrote jobs; without Redis, its 5-second look finds them. */
export function announceJobs(ctx: Pick<ServiceContext, 'messages'>): void {
  announce(ctx, 'queue', 'outbox')
}

/**
 * The queues whose jobs in flight Redis lost: it restarted and kept nothing (decision 0007), so the oldest job sent within
 * the hour no longer holds its dedupe key, which every job keeps from `add` until its row is finished. One look per
 * queue with jobs in flight. A job sent this moment by another relay may not hold its key yet; sending its queue's jobs
 * again then adds nothing, as each one still in flight holds its key.
 */
async function lostQueues(db: DbOrTx, queue: WorkQueue, sendable: string[], since: Date): Promise<string[]> {
  const oldest = await db.selectDistinctOn([queueOutbox.queue], { queue: queueOutbox.queue, id: queueOutbox.id }).from(queueOutbox)
    .where(and(isNull(queueOutbox.finishedAt), gte(queueOutbox.sentAt, since), inArray(queueOutbox.queue, sendable)))
    .orderBy(queueOutbox.queue, queueOutbox.sentAt)
  const lost: string[] = []
  for (const row of oldest) {
    if (!await queue.holds(row.queue, row.id)) lost.push(row.queue)
  }
  return lost
}

/**
 * Sends the outbox's jobs that are due (`runAt` passed) to the queue, and the sent ones not done after
 * `OUTBOX_RESEND_MS` again, or at once when Redis lost them (`lostQueues`), each under its outbox id (one job while it
 * is in flight). Each is marked sent first, with
 * its data read in the same step, so a job replaced meanwhile (`enqueue` with its key) gets a row of its own instead
 * of being marked sent with data that never went. How many it sent.
 */
export async function relayOutbox(db: DbOrTx, queue: WorkQueue, now = new Date()): Promise<number> {
  db = kernelData.db({ db })
  // A full batch may have more behind it: go round again until one comes short (what it sent is marked, so no row comes twice).
  let total = 0
  for (let sent = RELAY_BATCH; sent === RELAY_BATCH;) {
    sent = await relayBatch(db, queue, now)
    total += sent
  }
  return total
}

/** One round of `relayOutbox`: at most `RELAY_BATCH` jobs. */
async function relayBatch(db: DbOrTx, queue: WorkQueue, now: Date): Promise<number> {
  // Only the queues defined here: a removed module's jobs would never be claimed. The jobs of a feature an admin
  // switched off stay in the outbox, unsent and kept, until it is on again (decision 0003 point 20.5), as do a switched-off
  // module's (decision 0014 point 5).
  const sendable = queues.entries().filter(([, definition]) => mayRun(definition)).map(([name]) => name)
  if (!sendable.length) return 0
  const resendBefore = new Date(now.getTime() - OUTBOX_RESEND_MS)
  const lost = await lostQueues(db, queue, sendable, resendBefore)
  const unsent = or(isNull(queueOutbox.sentAt), lt(queueOutbox.sentAt, resendBefore), lost.length ? inArray(queueOutbox.queue, lost) : undefined)
  const due = and(isNull(queueOutbox.finishedAt), lte(queueOutbox.runAt, now), unsent, inArray(queueOutbox.queue, sendable))
  // Another relay (a second worker) skips the rows this one holds, and `enqueue` waits for them.
  const rows = await db.transaction(async (tx) => {
    const found = await tx.select().from(queueOutbox).where(due).orderBy(queueOutbox.runAt, queueOutbox.createdAt).limit(RELAY_BATCH).for('update', { skipLocked: true })
    if (found.length) await tx.update(queueOutbox).set({ sentAt: now }).where(inArray(queueOutbox.id, found.map(row => row.id)))
    return found
  })
  for (const [at, row] of rows.entries()) {
    try {
      await queue.add(row.queue, { outbox: row.id, data: row.payload, causedBy: row.causedBy, traceParent: row.traceParent } satisfies JobPayload, { dedupeKey: row.id })
    } catch (error) {
      // Redis is away: the jobs not added are marked as they were, so the next round sends them, not an hour later.
      for (const left of rows.slice(at)) {
        await db.update(queueOutbox).set({ sentAt: left.sentAt }).where(and(eq(queueOutbox.id, left.id), eq(queueOutbox.sentAt, now)))
      }
      throw error
    }
  }
  return rows.length
}

/** How a job ended: done, or given up with its last error. */
export interface JobOutcome {
  gaveUp: boolean
  attempts: number
  error?: unknown
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

/** Marks a job's row finished: how it ended, its data cleared (it may hold a person's); kept for its retention period. */
async function finish(db: DbOrTx, id: string, outcome: JobOutcome): Promise<void> {
  await db.update(queueOutbox).set({
    finishedAt: new Date(),
    outcome: outcome.gaveUp ? 'gave-up' : 'done',
    attempts: outcome.attempts,
    error: outcome.gaveUp && outcome.error !== undefined ? errorText(outcome.error) : null,
    payload: {}
  }).where(and(eq(queueOutbox.id, id), isNull(queueOutbox.finishedAt)))
}

/** A job done (delivered, or given up): its row is marked finished (`finish`). */
export async function settleJob(db: DbOrTx, job: QueuedJob, outcome: JobOutcome = { gaveUp: false, attempts: job.attempt }): Promise<void> {
  db = kernelData.db({ db })
  const { outbox } = payloadOf(job)
  if (typeof outbox === 'string') await finish(db, outbox, outcome)
}

/**
 * Runs the outbox's jobs that are due by `now` in this process, one try each as try `attempt` (tests; the worker runs
 * them for real): a job done, or failed on its last try (given up), is finished; one that failed with tries left
 * waits. What it ran, by queue, in order. A test steps through the tries itself (`attempt`); the waits between them,
 * the claims and the time limits are the consumer's alone (`QueueConsumer`), tested there.
 */
export async function runQueuedJobs(ctx: ServiceContext, attempt = 1, now = new Date()): Promise<string[]> {
  const ran: string[] = []
  const due = and(isNull(queueOutbox.finishedAt), lte(queueOutbox.runAt, now))
  for (const row of await kernelData.db(ctx).select().from(queueOutbox).where(due).orderBy(queueOutbox.runAt, queueOutbox.createdAt)) {
    const definition = queues.get(row.queue)
    if (!definition || !mayRun(definition)) continue
    ran.push(row.queue)
    // Sent, as the relay marks it: a job its handler queues again under its own key then gets a row of its own, as on
    // the worker, instead of taking this one's data and being finished with it.
    if (!row.sentAt) await kernelData.db(ctx).update(queueOutbox).set({ sentAt: now }).where(eq(queueOutbox.id, row.id))
    const last = attempt > definition.retries
    try {
      await inJobOf(row.queue, 'job', row.causedBy, row.traceParent, attempt, id => definition.handle(withRequestId(ctx, id), row.payload as never, { attempt, last, signal: new AbortController().signal }))
    } catch (error) {
      // An open breaker (decision 0018 point 13.8), or a job left to another container (decision 0004 point 6.1), is waited
      // for, as the consumer does: never given up.
      if (!last || openBreakerIn(error) || error instanceof QueueHandBack) continue
      await inJobOf(row.queue, 'job give-up', row.causedBy, row.traceParent, attempt, id => definition.giveUp(withRequestId(ctx, id), row.payload as never, error))
      await finish(kernelData.db(ctx), row.id, { gaveUp: true, attempts: attempt, error })
      continue
    }
    await finish(kernelData.db(ctx), row.id, { gaveUp: false, attempts: attempt })
  }
  return ran
}

/** The names of the queues defined in this process (core's and the loaded modules'), for the metrics' fixed set of queues. */
export function queueNames(): string[] {
  return queues.names()
}

/**
 * What waits in the outbox, per queue, for the metrics (decision 0018 point 11.4): the jobs not finished whose time has come
 * and the oldest one's time. One grouped read over the unfinished jobs (`queue_outbox_due_idx`, which holds only those).
 */
export async function queueBacklog(db: DbOrTx, now = new Date()): Promise<{ queue: string, waiting: number, oldestDueAt: Date }[]> {
  db = kernelData.db({ db })
  const rows = await db
    .select({ queue: queueOutbox.queue, waiting: sql<number>`count(*)::int`, oldest: sql<Date>`min(${queueOutbox.runAt})` })
    .from(queueOutbox)
    .where(and(isNull(queueOutbox.finishedAt), lte(queueOutbox.runAt, now)))
    .groupBy(queueOutbox.queue)
  return rows.map(row => ({ queue: row.queue, waiting: row.waiting, oldestDueAt: new Date(row.oldest) }))
}

/** The feature a core queue belongs to (`webhooks.deliver` → `webhooks`); null for a queue that belongs to none. */
export function featureOfQueue(queue: string): string | null {
  return queues.get(queue)?.feature ?? null
}

/**
 * How many jobs of each part's queues gave up, each part counted from its own `since` (the fault boundary's window, or
 * its module's last resume): its health (decision 0003 point 20.6, as `failedJobsOf` is a module's). One query for every
 * part, bounded by the outbox's retention. A part with no queue, or no job that gave up, is left out.
 */
export async function failedJobsOfParts(db: DbOrTx, since: ReadonlyMap<string, Date>): Promise<Map<string, number>> {
  db = kernelData.db({ db })
  const byQueue = new Map(queues.entries().flatMap(([name, definition]) => {
    const part = definition.feature
    const from = part === undefined ? undefined : since.get(part)
    return part !== undefined && from ? [[name, { part, from }] as const] : []
  }))
  const counts = new Map<string, number>()
  if (!byQueue.size) return counts
  const rows = await db.select({ queue: queueOutbox.queue, failed: count() }).from(queueOutbox)
    .where(and(eq(queueOutbox.outcome, 'gave-up'), or(...[...byQueue].map(([queue, { from }]) => and(eq(queueOutbox.queue, queue), gte(queueOutbox.finishedAt, from))))))
    .groupBy(queueOutbox.queue)
  for (const row of rows) {
    const part = byQueue.get(row.queue)?.part
    if (part !== undefined) counts.set(part, (counts.get(part) ?? 0) + row.failed)
  }
  return counts
}

/**
 * How many jobs gave up since `since`, per queue, for the System status page (decision 0018 point 11.8). Bounded by the
 * outbox's retention (7 days by default).
 */
export async function failedJobsByQueue(db: DbOrTx, since: Date): Promise<{ queue: string, failed: number }[]> {
  db = kernelData.db({ db })
  return db.select({ queue: queueOutbox.queue, failed: count() }).from(queueOutbox)
    .where(and(eq(queueOutbox.outcome, 'gave-up'), gte(queueOutbox.finishedAt, since)))
    .groupBy(queueOutbox.queue)
}

/**
 * The ids of the events that still have a delivery waiting or running (decision 0014 point 4), read as the kernel,
 * whose table the queue's rows are: the events' retention keeps such an event until it is delivered or given up, and
 * the rebuild waits for them. Few at any time: a delivery's row is finished once it ran or was given up.
 */
export async function eventsWithUnfinishedDelivery(ctx: { db: DbOrTx }): Promise<string[]> {
  const rows = await kernelData.db(ctx).selectDistinct({ eventId: queueOutbox.eventId }).from(queueOutbox)
    .where(and(isNotNull(queueOutbox.eventId), isNull(queueOutbox.finishedAt)))
  return rows.map(row => row.eventId!)
}

/** One delivery of an event to a subscriber, as its job's row records it (decision 0014 point 4). */
export interface EventDelivery {
  id: string
  queue: string
  eventId: string
  outcome: string | null
  attempts: number | null
  error: string | null
  createdAt: Date
  finishedAt: Date | null
}

const deliveryColumns = { id: queueOutbox.id, queue: queueOutbox.queue, eventId: queueOutbox.eventId, outcome: queueOutbox.outcome, attempts: queueOutbox.attempts, error: queueOutbox.error, createdAt: queueOutbox.createdAt, finishedAt: queueOutbox.finishedAt }

/** The deliveries of events that gave up, newest first, a page at a time (`limit`, `offset`), with their total; only `id` when given. */
export async function failedEventDeliveries(db: DbOrTx, page: { limit: number, offset: number, id?: string }): Promise<{ items: EventDelivery[], total: number }> {
  db = kernelData.db({ db })
  const gaveUp = and(isNotNull(queueOutbox.eventId), eq(queueOutbox.outcome, 'gave-up'), page.id ? eq(queueOutbox.id, page.id) : undefined)
  const [rows, [total]] = await Promise.all([
    db.select(deliveryColumns).from(queueOutbox).where(gaveUp).orderBy(desc(queueOutbox.finishedAt)).limit(page.limit).offset(page.offset),
    db.select({ value: count() }).from(queueOutbox).where(gaveUp)
  ])
  return { items: rows as EventDelivery[], total: total?.value ?? 0 }
}

/**
 * Delivers an event to a subscriber again (decision 0014 point 4, an admin's resend): the delivery `id` that gave up
 * is marked `retried` and a new job of its queue is written in `tx`, with the event's id. The new job's id, or null
 * when `id` is no delivery that gave up (resent already, or still under way). Call `announceJobs` after the commit.
 */
export async function resendEventDelivery(tx: DbOrTx, id: string): Promise<string | null> {
  tx = kernelData.db({ db: tx })
  const [row] = await tx.update(queueOutbox).set({ outcome: 'retried' })
    .where(and(eq(queueOutbox.id, id), isNotNull(queueOutbox.eventId), eq(queueOutbox.outcome, 'gave-up')))
    .returning({ queue: queueOutbox.queue, eventId: queueOutbox.eventId })
  if (!row?.eventId) return null
  const definition = queues.get(row.queue)
  if (!definition) return null
  return enqueue(tx, definition as QueueDefinition<{ event: string }>, { event: row.eventId }, { key: row.eventId, eventId: row.eventId })
}
