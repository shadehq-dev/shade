import type { Paginated } from '../../../../kernel/common.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { parseInput } from '../../../../kernel/errors.ts'
import { assertSignedIn, can } from '../../../../kernel/permissions.ts'
import type { Action } from '../../../../kernel/actions.ts'
import { getCollection, listCollections } from '../../entries/shared/index.ts'
import { limitedTrashedEntries, purgeEntry, purgeExpiredEntries, trashedEntries } from '../../entries/server/index.ts'
import { purgeExpiredMedia, purgeMedia, trashedMedia } from '../../../../modules/media/media/server/index.ts'
import { registerRetention, retentionDays } from '../../../../features/retention/server/index.ts'
import { teamMemberNames } from '../../../team/team/server/index.ts'
import { TrashQuery, type EmptyTrashResult, type TrashItem } from '../shared/trash.ts'
import { own } from './data.ts'

/*
 * The trash (decision 0008 point 14): the one Trash screen for entries and media, "Empty trash", and retention's `trash`
 * kind. Each owner keeps its own mark and its own restore and delete forever: entries in `entry_trash`
 * (`features/entries/server/trash.ts`), media on its row (`modules/media/media/server/trash.ts`). This part only lists them
 * together and empties them, each item through its owner's service.
 */

/** Retention's kind for the trash, and how long it waits by default. */
const TRASH_RETENTION = 'trash'
const DAY_MS = 24 * 60 * 60 * 1000
/** The most items one "Empty trash" deletes; the rest stay for the next. */
const EMPTY_AT_ONCE = 500

/** The collections whose entries the actor may delete (and so find in the trash). */
function deletableCollections(ctx: ServiceContext): string[] {
  return listCollections().filter(collection => !collection.singleton && can(ctx.actor, `collections.${collection.slug}.delete` as Action)).map(collection => collection.slug)
}

/**
 * The trash: entries and media together, most recently deleted first, or one `type`. Only what the team member may
 * delete: entries of the collections they hold `delete` on, media with `media.delete`. Signed in (UNAUTHORIZED).
 */
export async function listTrash(ctx: ServiceContext, query: Partial<TrashQuery>): Promise<Paginated<TrashItem>> {
  assertSignedIn(ctx.actor)
  const { page, perPage, type } = parseInput(TrashQuery, query)
  // The first `page * perPage` of each, merged: a page of both in order (the trash holds the trash's period at most).
  const wanted = page * perPage
  const slugs = type === 'media' ? [] : deletableCollections(ctx)
  const withMedia = type !== 'entry' && can(ctx.actor, 'media.delete')
  const [entries, media] = await Promise.all([
    trashedEntries(ctx, slugs, wanted),
    withMedia ? trashedMedia(ctx, wanted) : { items: [], total: 0 }
  ])
  const merged = [
    ...entries.items.map(item => ({ type: 'entry' as const, collection: item.collection, id: item.id, title: item.title, deletedAt: item.deletedAt, deletedBy: item.deletedBy })),
    ...media.items.map(item => ({ type: 'media' as const, collection: null, id: item.id, title: item.filename, deletedAt: item.deletedAt, deletedBy: item.deletedBy }))
  ].sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime()).slice((page - 1) * perPage, wanted)
  const names = await teamMemberNames(ctx, merged.map(item => item.deletedBy))
  const days = await retentionDays(ctx, TRASH_RETENTION)
  const limited = await limitedTrashedEntries(ctx, merged.flatMap(item => (item.collection ? [{ collection: item.collection, id: item.id }] : [])))
  return {
    items: merged.map(item => ({
      ...item,
      ...(item.type === 'entry' && limited.has(`${item.collection}/${item.id}`) ? { limited: true as const } : {}),
      collectionLabel: item.collection ? getCollection(item.collection)?.labels.singular ?? item.collection : null,
      deletedAt: item.deletedAt.toISOString(),
      deletedBy: item.deletedBy ? names.get(item.deletedBy) ?? null : null,
      purgeAt: new Date(item.deletedAt.getTime() + days * DAY_MS).toISOString()
    })),
    total: entries.total + media.total,
    page,
    perPage
  }
}

/**
 * Empties the trash: deletes forever what the team member may delete, up to EMPTY_AT_ONCE items, each as
 * `purgeEntry` and `purgeMedia` do (audited one by one). What is still used stays, and is counted as kept.
 */
export async function emptyTrash(ctx: ServiceContext): Promise<EmptyTrashResult> {
  assertSignedIn(ctx.actor)
  const items: TrashItem[] = []
  let total = 0
  for (let page = 1; items.length < EMPTY_AT_ONCE; page++) {
    const found = await listTrash(ctx, { page, perPage: 100 })
    total = found.total
    items.push(...found.items)
    if (found.items.length < 100) break
  }
  let deleted = 0
  let waiting = items.slice(0, EMPTY_AT_ONCE)
  // Again while a pass deletes something: what is used only by another item in the trash goes once that one has.
  for (let progress = true; progress && waiting.length;) {
    const still: TrashItem[] = []
    for (const item of waiting) {
      try {
        if (item.type === 'media') await purgeMedia(ctx, item.id)
        else await purgeEntry(ctx, item.collection!, item.id)
        deleted++
      } catch (error) {
        // Still used: it stays. Gone meanwhile (deleted or restored by someone else): nothing to do. Outside the member's
        // entry limit (decision 0010 point 19): it stays, kept.
        const code = (error as { code?: string }).code
        if (code === 'FORBIDDEN') continue
        if (code === 'CONFLICT') still.push(item)
        else if (code !== 'NOT_FOUND') throw error
      }
    }
    progress = still.length < waiting.length
    waiting = still
  }
  return { deleted, kept: Math.max(0, total - deleted) }
}

// The trash's period (Dimitri, 14 November 2026): 30 days by default, set by admins under Retention. Entries first, so
// media used only by an entry that goes in the same run goes too.
registerRetention({
  key: TRASH_RETENTION,
  label: 'retention.kinds.trash',
  help: 'retention.kinds.trashHelp',
  defaultDays: 30,
  minDays: 1,
  purge: own(async (db, before) => await purgeExpiredEntries({ db }, before) + await purgeExpiredMedia({ db }, before))
})
