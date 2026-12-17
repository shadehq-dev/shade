import { requiredFilesPort } from '../../../../kernel/service-ports.ts'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { notFound } from '../../../../kernel/errors.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import { findMediaUsers, unreferencedOf } from '../../../../kernel/references/index.ts'
import { MEDIA_TARGET } from '../../../content/fields/server/index.ts'
import type { MediaUsage } from '../shared/media.ts'
import { mediaFilesDeleted } from './deleted-files.ts'
import { moduleMediaUsers } from './manifest.ts'
import { media as mediaTable, mediaOrphans } from './media.sql.ts'
import { db } from './data.ts'

/*
 * What the library's services (media.ts) and its trash (trash.ts) read and do alike: an item's row, where it is used,
 * and deleting its stored files.
 */

export type MediaRow = typeof mediaTable.$inferSelect

/**
 * The item of `id` in the library, locked `FOR UPDATE` with `lock`; NOT_FOUND when there is none or it is in the trash
 * (decision 0008 point 14). The lock is the one a save's `FOR KEY SHARE` waits for (`mediaBriefsOf`).
 */
export async function findRow(db: DbOrTx, id: string, lock = false, place: 'library' | 'trash' = 'library'): Promise<MediaRow> {
  const key = normalizeUuid(id)
  if (!key) throw notFound({ key: 'media.errors.notFound' }, 'Media item not found')
  const query = db.select().from(mediaTable).where(and(eq(mediaTable.id, key), place === 'library' ? isNull(mediaTable.deletedAt) : isNotNull(mediaTable.deletedAt)))
  const [row] = lock ? await query.for('update') : await query
  if (!row) throw notFound({ key: 'media.errors.notFound' }, 'Media item not found')
  return row
}

/**
 * Deletes stored files; one the storage would not delete is remembered in `media_orphans` and retried by the
 * `media.orphans` job (decision 0008 point 8), so no file is left in the bucket with nothing pointing at it. The
 * addresses of the files deleted go to `mediaFilesDeleted` (a CDN in front of them is purged, decision 0016 point 11.3).
 */
export async function deleteOrRemember(ctx: ServiceContext, keys: readonly string[]): Promise<void> {
  const results = await Promise.allSettled(keys.map(key => requiredFilesPort(ctx).delete(key)))
  const failed = keys.filter((_, index) => results[index]!.status === 'rejected')
  if (failed.length) await db(ctx).insert(mediaOrphans).values(failed.map(storageKey => ({ storageKey }))).onConflictDoNothing()
  await mediaFilesDeleted(ctx, keys.filter((_, index) => results[index]!.status === 'fulfilled'))
}

/**
 * Every place a media item is used: entries (working copy or published), the default social image, and modules' own uses
 * (a theme's fonts). Entries in the trash only with `trashed` (deleting forever: their rows still hold it), each marked.
 */
export async function usageOf(db: DbOrTx, id: string, options: { trashed?: boolean } = {}): Promise<MediaUsage[]> {
  const usage: MediaUsage[] = (await findMediaUsers({ db }, id)).filter(user => options.trashed || !user.trashed).map(user => ({
    kind: user.kind ?? 'entry',
    collection: user.collection,
    id: user.id,
    title: user.title,
    in: user.in,
    locations: user.locations,
    ...(user.trashed ? { trashed: true as const } : {})
  })).sort((a, b) => Number(a.kind !== 'entry') - Number(b.kind !== 'entry'))
  // Where modules use it beyond their collections' fields (decision 0012): the website module's theme fonts.
  for (const [plugin, find] of moduleMediaUsers()) {
    for (const use of await find(db, id)) {
      usage.push({ kind: 'package', collection: null, id: plugin, title: use.title, in: use.live === false ? ['latest'] : ['latest', 'published'], locations: use.locations })
    }
  }
  return usage
}

/**
 * The library's items nothing refers to (RS5f): no row of the references index points at them, and no registered
 * answer (the settings' social image, a module's own use) finds one. The screen is after 0.1.0; this is the query.
 */
export async function unusedMediaOf(handle: DbOrTx): Promise<MediaRow[]> {
  const rows = await handle.select().from(mediaTable).where(isNull(mediaTable.deletedAt))
  const unreferenced = await unreferencedOf(handle, MEDIA_TARGET, rows.map(row => row.id))
  const unused: MediaRow[] = []
  for (const row of rows) {
    if (!unreferenced.has(row.id)) continue
    if ((await findMediaUsers({ db: handle }, row.id)).length) continue
    unused.push(row)
  }
  return unused
}
