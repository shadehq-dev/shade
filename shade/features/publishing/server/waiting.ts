import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { releaseItems, releases } from './releases.sql.ts'
import { reviewRequests } from './reviews.sql.ts'
import { scheduledPublications } from './schedules.sql.ts'

/**
 * The versions of an entry that are waiting to be published (`@shadestack/plugin-sdk/server`, decision 0013): the
 * version kept by an item of an open release (0012), by a pending schedule to publish it (0012), or by a pending review
 * request (0012). Each goes live as it was kept, whatever was saved since, so what belongs to the entry beside its
 * versions (the website's local styles of its nodes) must stay while one of them still has it. Older release items and
 * schedules without a version publish the latest one, which is the working copy; they add none here. A release's own
 * schedule publishes its items, which are counted already. Ids as stored, lowercase, each once.
 */
export async function versionsAwaitingPublish(db: DbOrTx, collection: string, entryId: string): Promise<string[]> {
  const s = scheduledPublications
  const [released, scheduled, reviewed] = await Promise.all([
    db.select({ versionId: releaseItems.versionId }).from(releaseItems)
      .innerJoin(releases, eq(releases.id, releaseItems.releaseId))
      .where(and(eq(releaseItems.collection, collection), eq(releaseItems.entryId, entryId), eq(releaseItems.action, 'publish'), isNotNull(releaseItems.versionId), eq(releases.status, 'open'))),
    db.select({ versionId: s.versionId }).from(s)
      .where(and(eq(s.targetType, 'entry'), eq(s.collection, collection), eq(s.targetId, entryId), eq(s.action, 'publish'), inArray(s.status, ['pending', 'running']), isNotNull(s.versionId))),
    db.select({ versionId: reviewRequests.versionId }).from(reviewRequests)
      .where(and(eq(reviewRequests.collection, collection), eq(reviewRequests.entryId, entryId), eq(reviewRequests.status, 'pending')))
  ])
  return [...new Set([...released, ...scheduled, ...reviewed].map(row => row.versionId!.toLowerCase()))].sort()
}
