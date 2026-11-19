import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { registerKeptVersions } from '../../entries/server/index.ts'
import { releaseEntries, releases } from './releases.sql.ts'
import { reviewRequests } from './reviews.sql.ts'
import { scheduledPublications } from './scheduled-publications.sql.ts'

/**
 * The versions publishing waits to publish (decision 0012), registered with entries (E4 point 2), so the versions'
 * retention leaves them however old and `versionsAwaitingPublish` names them: the version kept by an item of an open
 * release, by a pending or running schedule to publish an entry, or by a pending review request. Older release items
 * and schedules without a version publish the latest one, which is the working copy; they add none here. A release's
 * own schedule publishes its items, which are counted already. Ids lowercase, each once (a union).
 */
function keptByPublishing(db: DbOrTx, collection: string, entryId?: string) {
  const s = scheduledPublications
  return db.select({ versionId: sql<string>`lower(${releaseEntries.versionId})` }).from(releaseEntries)
    .innerJoin(releases, eq(releases.id, releaseEntries.releaseId))
    .where(and(eq(releaseEntries.collection, collection), entryId === undefined ? undefined : eq(releaseEntries.entryId, entryId), eq(releaseEntries.action, 'publish'), isNotNull(releaseEntries.versionId), eq(releases.status, 'open')))
    .union(db.select({ versionId: sql<string>`lower(${s.versionId})` }).from(s)
      .where(and(eq(s.targetType, 'entry'), eq(s.collection, collection), entryId === undefined ? undefined : eq(s.targetId, entryId), eq(s.action, 'publish'), inArray(s.status, ['pending', 'running']), isNotNull(s.versionId))))
    .union(db.select({ versionId: sql<string>`lower(${reviewRequests.versionId}::text)` }).from(reviewRequests)
      .where(and(eq(reviewRequests.collection, collection), entryId === undefined ? undefined : eq(reviewRequests.entryId, entryId), eq(reviewRequests.status, 'pending'))))
}

registerKeptVersions('publishing', keptByPublishing)
