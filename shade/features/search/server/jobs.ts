import { registerCoreSchedule } from '../../../kernel/schedules/registry.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { subscribe } from '../../../kernel/events/index.ts'
import { resolveModel, type Model } from '../../../modules/content/entries/server/index.ts'
import { listCollections } from '../../../modules/content/entries/shared/index.ts'
import { recordError } from '../../../modules/errors/errors/server/index.ts'
import { announceJobs, defineQueue, enqueue, jobUnfinished } from '../../../kernel/queue/queue.ts'
import { indexEntry, needsRebuild, rebuildPage, siteLanguages } from './indexer.ts'
import { db } from './data.ts'

/*
 * What keeps the index current (decision 0008 point 12.4). A save, publish, unpublish or delete of an entry is an event
 * (decision 0014) this part subscribes to, durably (`search.index`): each delivery writes the entry's rows from its
 * state then, so the order of deliveries never matters, a publish is never slowed, and a crash after the commit loses
 * none. A collection whose fields, languages or
 * `searchText` changed, or that was never indexed, is built again by `search.rebuild`, found by a schedule.
 */

/** The jobs wait while an admin has the feature off, and run when it is on again (decision 0003 point 20.5). */
const SETTINGS = { feature: 'search', concurrency: 2, retries: 5, backoffMs: 30_000, timeoutMs: 55_000 } as const

const failure = async (ctx: ServiceContext, what: string, error: unknown): Promise<void> => {
  await recordError(ctx, { source: 'job', scope: 'search', error: new Error(`${what}: ${error instanceof Error ? error.message : String(error)}`) }).catch(() => null)
}

// Every change of an entry, from any surface: its rows written again from its state then. While an admin has the search
// off, the deliveries wait, so the index is current when it is on again (decision 0003 point 20.5).
for (const verb of ['saved', 'published', 'unpublished', 'deleted'] as const) {
  subscribe(`entries.entry.${verb}`, 'search.index', async (ctx, event) => {
    await indexEntry(ctx, (event.data as { collection: string }).collection, event.subject.id)
  }, { feature: 'search' })
}

/** One page of a collection's build. */
interface RebuildJob {
  collection: string
  /** Where the last page ended; null for the first. */
  after: string | null
  /** When the build began (ISO), carried from page to page: what Settings counts the entries indexed from. */
  startedAt?: string
}

/** Builds a collection's rows, a page of entries at a time (`after`: where the last page ended). */
export const rebuildQueue = defineQueue<RebuildJob>({
  name: 'search.rebuild',
  ...SETTINGS,
  handle: async (ctx, { collection, after, startedAt }) => {
    const next = await rebuildPage(ctx, collection, after)
    if (next !== null) await enqueue(db(ctx), rebuildQueue, { collection, after: next, ...(startedAt ? { startedAt } : {}) }, { key: `rebuild:${collection}` })
  },
  giveUp: (ctx, { collection }, error) => failure(ctx, `The search could not build the index of ${collection}`, error)
})

/**
 * Queues the build of every collection that needs one (never indexed, or built under other fields or languages).
 * The collections queued.
 */
export async function queueRebuilds(ctx: ServiceContext): Promise<string[]> {
  const languages = await siteLanguages(db(ctx))
  const queued = await queueBuilds(db(ctx), async model => needsRebuild(db(ctx), model, languages))
  if (queued.length) announceJobs(ctx)
  return queued
}

/**
 * Queues the build of each loaded collection `wanted` picks, unless one is under way; the collections queued. One chain
 * of jobs per collection: the next page replaces the page that ran, under the same key, so a second chain would be
 * cut off by the first one's next page. The caller announces the jobs after its commit (`announceJobs`).
 */
export async function queueBuilds(db: DbOrTx, wanted: (model: Model) => Promise<boolean>): Promise<string[]> {
  const startedAt = new Date().toISOString()
  const queued: string[] = []
  for (const { slug } of listCollections()) {
    let model
    try {
      model = resolveModel(slug)
    } catch {
      continue
    }
    if (await jobUnfinished(db, rebuildQueue, `rebuild:${slug}`) || !await wanted(model)) continue
    await enqueue(db, rebuildQueue, { collection: slug, after: null, startedAt }, { key: `rebuild:${slug}` })
    queued.push(slug)
  }
  return queued
}

// The worker looks every minute: a first start, a language added, a module with other fields or `searchText`.
registerCoreSchedule({
  name: 'search.reconcile',
  feature: 'search',
  intervalMs: 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await queueRebuilds(ctx)
  }
})
