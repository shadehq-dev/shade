import { gte, sql } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { announceJobs, unfinishedJobs } from '../../../../kernel/queue/queue.ts'
import type { SearchRebuildStatus } from '../shared/index.ts'
import { queueBuilds, rebuildQueue } from './jobs.ts'
import { searchDocuments } from './search.sql.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * Building the index again from Settings (decision 0008 point 12.4): an admin's button for an index that went wrong
 * (a job lost between an entry's commit and its queue, a database restored without it). Admins only
 * (`settings.update`): it reads every collection's text, which the screen never shows.
 */

/**
 * Queues a build of every collection, also one whose rows look current; a collection whose build is under way keeps
 * it. Audited. How it is going.
 */
export async function rebuildSearchIndex(ctx: ServiceContext): Promise<SearchRebuildStatus> {
  assertCan(ctx.actor, 'settings.update')
  const queued = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const collections = await queueBuilds(tx, async () => true)
    await recordAudit(withDb(ctx, tx), ctx, { action: 'search.rebuild', targetType: 'search-index', summary: 'Rebuilt the search index', meta: { collections } })
    return collections
  })
  if (queued.length) announceJobs(ctx)
  return searchRebuildStatus(ctx)
}

/** Whether a build is under way, and how many entries it indexed since the oldest one began. Admins only. */
export async function searchRebuildStatus(ctx: ServiceContext): Promise<SearchRebuildStatus> {
  assertCan(ctx.actor, 'settings.update')
  const jobs = await unfinishedJobs(db(ctx), rebuildQueue)
  if (!jobs.length) return { rebuilding: false, indexed: 0 }
  // ISO times sort as text; a job queued before builds carried their start counts nothing.
  const startedAt = jobs.map(job => job.startedAt).filter(at => at !== undefined).sort()[0]
  if (startedAt === undefined) return { rebuilding: true, indexed: 0 }
  const [row] = await db(ctx).select({ indexed: sql<number>`count(distinct (${searchDocuments.collection}, ${searchDocuments.entryId}))::int` })
    .from(searchDocuments).where(gte(searchDocuments.indexedAt, new Date(startedAt)))
  return { rebuilding: true, indexed: row?.indexed ?? 0 }
}
