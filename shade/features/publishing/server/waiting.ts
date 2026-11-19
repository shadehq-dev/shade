import { and, eq, inArray, isNotNull, sql, type SQLWrapper } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { releaseEntries, releases } from './releases.sql.ts'
import { reviewRequests } from './reviews.sql.ts'
import { scheduledPublications } from './scheduled-publications.sql.ts'

/**
 * The versions of an entry that are waiting to be published (`@shadestack/plugin-sdk/server`, decision 0013): the
 * version kept by an item of an open release (0012), by a pending schedule to publish it (0012), or by a pending review
 * request (0012). Each goes live as it was kept, whatever was saved since, so what belongs to the entry beside its
 * versions (the website's local styles of its nodes) must stay while one of them still has it. Older release items and
 * schedules without a version publish the latest one, which is the working copy; they add none here. A release's own
 * schedule publishes its items, which are counted already. Ids as stored, lowercase, each once.
 */
export function versionsAwaitingPublish(db: DbOrTx, collection: string, entryId: string): Promise<string[]> {
  return awaiting(db, collection, entryId)
}

/**
 * The same for every entry of a collection, as a query for the versions' retention (`kept-data.ts`): it runs inside the
 * purge's DELETE, so a version a release, schedule or review takes while the purge runs is seen there.
 */
export function versionsAwaitingPublishIn(db: DbOrTx, collection: string): SQLWrapper {
  return awaitingQuery(db, collection, undefined)
}

async function awaiting(db: DbOrTx, collection: string, entryId: string | undefined): Promise<string[]> {
  return (await awaitingQuery(db, collection, entryId)).map(row => row.versionId).sort()
}

/** The ids, lowercase, each once (a union). */
function awaitingQuery(db: DbOrTx, collection: string, entryId: string | undefined) {
  const s = scheduledPublications
  return db.select({ versionId: sql<string>`lower(${releaseEntries.versionId})` }).from(releaseEntries)
    .innerJoin(releases, eq(releases.id, releaseEntries.releaseId))
    .where(and(eq(releaseEntries.collection, collection), entryId === undefined ? undefined : eq(releaseEntries.entryId, entryId), eq(releaseEntries.action, 'publish'), isNotNull(releaseEntries.versionId), eq(releases.status, 'open')))
    .union(db.select({ versionId: sql<string>`lower(${s.versionId})` }).from(s)
      .where(and(eq(s.targetType, 'entry'), eq(s.collection, collection), entryId === undefined ? undefined : eq(s.targetId, entryId), eq(s.action, 'publish'), inArray(s.status, ['pending', 'running']), isNotNull(s.versionId))))
    .union(db.select({ versionId: sql<string>`lower(${reviewRequests.versionId}::text)` }).from(reviewRequests)
      .where(and(eq(reviewRequests.collection, collection), entryId === undefined ? undefined : eq(reviewRequests.entryId, entryId), eq(reviewRequests.status, 'pending'))))
}
