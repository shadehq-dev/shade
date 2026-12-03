import { and, count, eq, gte, isNull, like } from 'drizzle-orm'
import { registerPluginOwnedData } from '../plugins/owned-data.ts'
import { kernelData } from '../data/module-data.ts'
import { afterCommit, asPlugin, pluginOfContext, type ServiceContext } from '../context.ts'
import type { DbOrTx } from '../db/index.ts'
import { forbidden, notFound } from '../errors.ts'
import { requireCapability } from '../plugins/capabilities/index.ts'
import type { ShadePlugin } from '../plugins/define.ts'
import { span } from '../trace.ts'
import { isPluginOn } from '../plugins/switch.ts'
import { QueueHandBack } from './consumer.ts'
import { announceJobs, cancelJob, defineQueue, enqueue, unregisterQueue, type EnqueueOptions } from './queue.ts'
import { queueOutbox } from './queue.sql.ts'
import type { RoomCheck } from '../ports.ts'

/*
 * Plugins' jobs (decision 0007 point 8.4): a trusted plugin declares its kinds of job in its manifest (`jobs`, each
 * `{ name, run, giveUp? }`) with their tries and limits in the `queue` capability, and asks for one with `enqueueJob`,
 * in the transaction of its change. Each runs on the worker, on core's queue, as the plugin's own actor; a job that
 * gave up counts on the plugin's health card. Its queue is `plugin:<plugin>:<job>`, never one of core's (`<part>.<queue>`).
 */

/** One try of a plugin's job: its data, the try (from 1), whether it is the last, and a signal for its time limit. */
type PluginJobRun<T = unknown> = (ctx: ServiceContext, data: T, job: { attempt: number, last: boolean, signal: AbortSignal }) => Promise<void>

/** A kind of job of a plugin (manifest part `jobs`). */
export interface PluginJob<T = unknown> {
  /** A short name, unique in the plugin; its parameters are under it in `capabilities.queue.queues`. */
  name: string
  /** One try, as the plugin's own actor; throws to be tried again. */
  run: PluginJobRun<T>
  /** Past its tries, with the last error, as the plugin's own actor: say where it failed (optional). */
  giveUp?: (ctx: ServiceContext, data: T, error: unknown) => Promise<void>
}

/** A queue's parameters in the `queue` capability. */
interface PluginQueueParams {
  retries: number
  backoffMs: number
  concurrency: number
  timeoutMs?: number
}

/** The usage limits' check before a plugin's new job (the `queued-jobs` limit), set by the limits part (`setRoomCheck`). */
let roomCheck: RoomCheck | null = null

/** Sets the check `enqueueJob` asks before it writes a plugin's job: the limits part's, at its import. */
export function setRoomCheck(check: RoomCheck | null): void {
  roomCheck = check
}

/** How long a job of a plugin that is off waits before it is looked at again. */
const PLUGIN_OFF_WAIT_MS = 60_000

/** A try's time limit when the capability names none. */
const PLUGIN_JOB_TIMEOUT_MS = 30_000

/** A plugin's job's queue name. */
export const pluginJobQueue = (plugin: string, job: string) => `plugin:${plugin}:${job}`

/** The plugin whose job's queue this is, or null for one of core's queues. */
export function pluginOfJobQueue(queue: string): string | null {
  const match = /^plugin:([^:]+):/.exec(queue)
  return match ? match[1]! : null
}

const declaredQueues = (plugin: ShadePlugin): Record<string, PluginQueueParams> =>
  (plugin.capabilities?.queue as { queues?: Record<string, PluginQueueParams> } | undefined)?.queues ?? {}

/** The queues registered for plugins' jobs, so a new load forgets them. */
let registered: string[] = []

/** Forgets the plugins' job queues (the catalog loading again). */
export function forgetPluginJobs(): void {
  for (const name of registered) unregisterQueue(name)
  registered = []
}

/** Registers a trusted plugin's jobs as queues, each run as the plugin's own actor while it is on. */
export function registerPluginJobs(plugin: ShadePlugin): void {
  const params = declaredQueues(plugin)
  // A plugin's own data type is its job's; the queue carries it as it was written.
  for (const job of (plugin.jobs ?? []) as readonly PluginJob[]) {
    const settings = params[job.name]
    if (!settings) continue
    const name = pluginJobQueue(plugin.name, job.name)
    defineQueue<unknown>({
      name,
      plugin: plugin.name,
      concurrency: settings.concurrency,
      retries: settings.retries,
      backoffMs: settings.backoffMs,
      timeoutMs: settings.timeoutMs ?? PLUGIN_JOB_TIMEOUT_MS,
      handle: async (ctx, data, try_) => {
        // Switched off after the job was sent: it goes back to wait, its try not counted, and the relay sends no more
        // of its jobs until the plugin is on again (decision 0014 point 5).
        if (!isPluginOn(plugin.name)) throw new QueueHandBack(PLUGIN_OFF_WAIT_MS, `The ${plugin.name} plugin is off`)
        await job.run(asPlugin(ctx, plugin.name), data, try_)
      },
      giveUp: async (ctx, data, error) => {
        await job.giveUp?.(asPlugin(ctx, plugin.name), data, error)
      }
    })
    registered.push(name)
  }
}

/** The declared job of the plugin whose context this is, with the `queue` capability; refused otherwise. */
async function ownJob(ctx: ServiceContext, name: string): Promise<{ name: string }> {
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'queue.errors.pluginsOwn' }, 'Jobs are a plugin\'s own: use the context SHADE gave the plugin\'s code')
  await requireCapability(ctx, 'queue')
  const queue = pluginJobQueue(plugin, name)
  if (!registered.includes(queue)) throw notFound(`The plugin has no job named "${name}" in its manifest's jobs`)
  return { name: queue }
}

/**
 * Asks for one of the plugin's jobs (decision 0007 point 8.4), with `data`, in the transaction of its change
 * (`withDb(ctx, tx)`): it exists exactly when the change commits. `runAt` waits until then; `key` keeps one waiting job
 * per key (a moved reminder replaces its job). Needs the `queue` capability; trusted plugins only.
 */
export async function enqueueJob<T>(ctx: ServiceContext, name: string, data: T, options: EnqueueOptions = {}): Promise<void> {
  const queue = await ownJob(ctx, name)
  await span('ctx.queue enqueue', { plugin: pluginOfContext(ctx) ?? undefined, job: name }, async () => {
    // The instance's queued-jobs limit (decision 0004 point 15): a plugin's new job is refused; core's own work and jobs already waiting go on.
    // Deny by default: without the limits' check (`setRoomCheck`), a plugin's job is refused, never let through.
    if (!roomCheck) throw new Error('No room check is installed, so a plugin\'s job can\'t be counted against the queued-jobs limit: load the limits part (shade/exports/core)')
    await roomCheck(kernelData.db(ctx), 'queued-jobs')
    await enqueue(kernelData.db(ctx), queue as never, data, options)
    await afterCommit(ctx, () => announceJobs(ctx))
  })
}

/** Takes back the plugin's job waiting under `key`; whether there was one. */
export async function cancelPluginJob(ctx: ServiceContext, name: string, key: string): Promise<boolean> {
  return cancelJob(kernelData.db(ctx), await ownJob(ctx, name), key)
}

// A plugin's jobs not finished go when it is uninstalled: its queues are gone, so the relay would never send them and
// they would count against the instance's queued-jobs limit for good. Its finished ones stay for their retention period.
registerPluginOwnedData({
  key: 'jobs',
  forget: kernelData.own(async (tx, plugin) => ({
    queuedJobs: (await tx.delete(queueOutbox).where(and(like(queueOutbox.queue, `${pluginJobQueue(plugin, '')}%`), isNull(queueOutbox.finishedAt))).returning({ id: queueOutbox.id })).length
  }))
})

/** How many of a plugin's jobs gave up since `since`: its health card (decision 0013 point 19). */
export async function failedJobsOf(db: DbOrTx, plugin: string, since: Date): Promise<number> {
  db = kernelData.db({ db })
  const [row] = await db.select({ value: count() }).from(queueOutbox)
    .where(and(like(queueOutbox.queue, `plugin:${plugin}:%`), eq(queueOutbox.outcome, 'gave-up'), gte(queueOutbox.finishedAt, since)))
  return row?.value ?? 0
}
