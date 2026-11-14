import { onCoreEvent } from '../../../kernel/events.ts'
import { registerCoreSchedule } from '../../../kernel/schedules/registry.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { resolveModel, type Model } from '../../entries/server/index.ts'
import { listCollections } from '../../entries/shared/index.ts'
import { recordError } from '../../errors/server/index.ts'
import { announceJobs, defineQueue, enqueue, jobUnfinished } from '../../queue/server/index.ts'
import { indexEntry, needsRebuild, rebuildPage, siteLanguages } from './indexer.ts'

/*
 * What keeps the index current (decision 0005 point 12.4). A save, publish, unpublish or delete of an entry queues one job,
 * `search.index`, per entry (a second one before it runs replaces it), which writes the entry's rows from its state
 * then; so the order of jobs never matters and a publish is never slowed. A collection whose fields, languages or
 * `searchText` changed, or that was never indexed, is built again by `search.rebuild`, found by a schedule.
 */

/** The jobs wait while an admin has the feature off, and run when it is on again (decision 0004 point 20.5). */
const SETTINGS = { feature: 'search', concurrency: 2, retries: 5, backoffMs: 30_000, timeoutMs: 55_000 } as const

const failure = async (ctx: ServiceContext, what: string, error: unknown): Promise<void> => {
  await recordError(ctx, { source: 'job', scope: 'search', error: new Error(`${what}: ${error instanceof Error ? error.message : String(error)}`) }).catch(() => null)
}

/** Writes one entry's rows. */
export const indexQueue = defineQueue<{ collection: string, id: string }>({
  name: 'search.index',
  ...SETTINGS,
  handle: (ctx, { collection, id }) => indexEntry(ctx, collection, id),
  giveUp: (ctx, { collection, id }, error) => failure(ctx, `The search could not index ${collection} ${id}`, error)
})

/** One page of a collection's build. */
export interface RebuildJob {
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
    if (next !== null) await enqueue(ctx.db, rebuildQueue, { collection, after: next, ...(startedAt ? { startedAt } : {}) }, { key: `rebuild:${collection}` })
  },
  giveUp: (ctx, { collection }, error) => failure(ctx, `The search could not build the index of ${collection}`, error)
})

/** Queues the entry's job, after its change committed. */
export async function queueIndex(ctx: ServiceContext, collection: string, id: string, db: DbOrTx = ctx.db): Promise<void> {
  await enqueue(db, indexQueue, { collection, id }, { key: `index:${collection}:${id}` })
  announceJobs(ctx)
}

// Every route that changes an entry sends one of these after the commit. The listener has no `feature`: while the
// feature is off the jobs still queue (and wait), so the index is current when it is on again.
for (const event of ['entry.saved', 'entry.published', 'entry.unpublished'] as const) {
  onCoreEvent(event, 'search.index', (ctx, { collection, entry }) => queueIndex(ctx, collection, entry.id))
}
onCoreEvent('entry.deleted', 'search.index', (ctx, { collection, id }) => queueIndex(ctx, collection, id))

/**
 * Queues the build of every collection that needs one (never indexed, or built under other fields or languages).
 * The collections queued.
 */
export async function queueRebuilds(ctx: ServiceContext): Promise<string[]> {
  const languages = await siteLanguages(ctx.db)
  const queued = await queueBuilds(ctx.db, async model => needsRebuild(ctx.db, model, languages))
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

// The worker looks every minute: a first start, a language added, a plugin with other fields or `searchText`.
registerCoreSchedule({
  name: 'search.reconcile',
  feature: 'search',
  intervalMs: 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await queueRebuilds(ctx)
  }
})
