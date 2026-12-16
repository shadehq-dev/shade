import { and, asc, count, desc, eq, isNotNull, lt } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { bumpCounter, USAGE_OWNER } from '../../../../kernel/counters/index.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { emitEvent, recordAudit } from '../../../../kernel/events/index.ts'
import type { Media } from '../shared/media.ts'
import { getMedia } from './media.ts'
import { deleteOrRemember, findRow, usageOf } from './rows.ts'
import { media as mediaTable, mediaOrphans } from './media.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'

/** A media row's bytes: the original and every variant (the storage counter's measure, RS5h). */
const bytesOf = (row: { size: number, variants: readonly { size: number }[] }) => row.size + row.variants.reduce((total, variant) => total + variant.size, 0)

/*
 * Media's part of the trash (decision 0008 point 14). Deleting an item moves it to the trash: it leaves the library,
 * every read and every check, and keeps its files. Restoring puts it back as it was; deleting it forever removes it
 * and its files. Permission `media.delete` for all three. The Trash screen (`features/trash`) lists it beside the
 * entries; retention deletes it forever after the trash's period.
 */

const stillUsed = (filename: string, usage: { title: string, trashed?: true }[]) => {
  const places = usage.map(use => `${use.title}${use.trashed ? ' (in the trash)' : ''}`).join(', ')
  return conflict({ key: 'media.errors.stillUsed', params: { file: filename, pages: places } }, `"${filename}" is still used in ${places}. Remove it there first.`)
}

/**
 * Moves a media item to the trash.
 * - Permission: `media.delete`. NOT_FOUND (also when it is in the trash already).
 * - CONFLICT while something outside the trash uses it (`getMediaUsage`); entries in the trash don't count.
 * - Its row is locked `FOR UPDATE`, so a save that links it meanwhile either commits first (and is seen) or waits and
 *   then finds it gone (`mediaBriefsOf`).
 * - Audit `media.trash` with the filename in meta. Its files stay until it is deleted forever.
 */
export async function deleteMedia(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'media.delete')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const current = await findRow(tx, id, true)
    const usage = await usageOf(tx, current.id)
    if (usage.length) throw stillUsed(current.filename, usage)
    await tx.update(mediaTable).set({ deletedAt: new Date(), deletedBy: teamMemberIdOf(ctx) }).where(eq(mediaTable.id, current.id))
    // Audited by the `media.file.changed` event's audit line: `media.trash`.
    await emitEvent(withDb(ctx, tx), 'media.file.changed', { type: 'media', id: current.id }, { filename: current.filename, change: 'trashed' })
  })
}

/** Puts a media item in the trash back in the library, as it was. Permission `media.delete`. NOT_FOUND. Audit `media.untrash`. */
export async function restoreMedia(ctx: ServiceContext, id: string): Promise<Media> {
  assertCan(ctx.actor, 'media.delete')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const current = await findRow(tx, id, true, 'trash')
    await tx.update(mediaTable).set({ deletedAt: null, deletedBy: null }).where(eq(mediaTable.id, current.id))
    // Audited by the `media.file.changed` event's audit line: `media.untrash`.
    await emitEvent(withDb(ctx, tx), 'media.file.changed', { type: 'media', id: current.id }, { filename: current.filename, change: 'restored' })
  })
  return getMedia(ctx, id)
}

/**
 * Deletes a media item in the trash forever, with its stored files.
 * - Permission `media.delete`. NOT_FOUND when it isn't in the trash.
 * - CONFLICT while anything uses it, entries in the trash included (their rows still hold it).
 * - The row goes in a transaction, then the original and every variant from storage after commit (a failed file delete
 *   is kept in `media_orphans` and retried by the `media.orphans` job). Audit `media.purge` with the filename in meta.
 */
export async function purgeMedia(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'media.delete')
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const current = await findRow(tx, id, true, 'trash')
    const usage = await usageOf(tx, current.id, { trashed: true })
    if (usage.length) throw stillUsed(current.filename, usage)
    await tx.delete(mediaTable).where(eq(mediaTable.id, current.id))
    // The storage counter (RS5h): the item's bytes are gone, in the same transaction.
    await bumpCounter(tx, USAGE_OWNER, 'storage', -bytesOf(current))
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'media.purge',
      targetType: 'media',
      targetId: current.id,
      summary: `Deleted "${current.filename}" forever`,
      meta: { filename: current.filename }
    })
    return current
  })
  await deleteOrRemember(ctx, [row.storageKey, ...row.variants.map(variant => variant.storageKey)])
}

/** A media item in the trash, as the Trash screen lists it. */
interface TrashedMedia {
  id: string
  filename: string
  deletedAt: Date
  deletedBy: string | null
}

/**
 * The media in the trash, most recently deleted first: the first `limit` (the Trash screen merges them with the entries),
 * and how many there are. No permission check: the caller checked `media.delete`.
 */
export async function trashedMedia(ctx: DataContext, limit: number): Promise<{ items: TrashedMedia[], total: number }> {
  const inTrash = isNotNull(mediaTable.deletedAt)
  const [rows, [total]] = await Promise.all([
    db(ctx).select({ id: mediaTable.id, filename: mediaTable.filename, deletedAt: mediaTable.deletedAt, deletedBy: mediaTable.deletedBy })
      .from(mediaTable).where(inTrash).orderBy(desc(mediaTable.deletedAt), desc(mediaTable.id)).limit(limit),
    db(ctx).select({ value: count() }).from(mediaTable).where(inTrash)
  ])
  return { items: rows.map(row => ({ ...row, deletedAt: row.deletedAt! })), total: total?.value ?? 0 }
}

/** How many expired media one run of retention looks at, oldest first; the rest wait for the next run (hourly). */
const MEDIA_PURGE_BATCH = 500

/**
 * Deletes forever the media that went to the trash before `before`, for retention's `trash` kind: how many went. At most
 * `limit` per run, the oldest first, so a large trash is worked off over several runs instead of in one transaction.
 * Each in a savepoint of its own; an item still used (by an entry in the trash) stays for a later run. Only the database
 * is touched: the files go to `media_orphans`, which the `media.orphans` job deletes.
 */
export async function purgeExpiredMedia(ctx: DataContext, before: Date, limit = MEDIA_PURGE_BATCH): Promise<number> {
  const expired = await db(ctx).select().from(mediaTable).where(and(isNotNull(mediaTable.deletedAt), lt(mediaTable.deletedAt, before)))
    .orderBy(asc(mediaTable.deletedAt), asc(mediaTable.id)).limit(limit)
  let deleted = 0
  for (const row of expired) {
    if ((await usageOf(db(ctx), row.id, { trashed: true })).length) continue
    await db(ctx).transaction(async (savepoint) => {
      await savepoint.delete(mediaTable).where(eq(mediaTable.id, row.id))
      // The storage counter (RS5h): the item's bytes are gone, in the same transaction.
      await bumpCounter(savepoint as DbOrTx, USAGE_OWNER, 'storage', -bytesOf(row))
      await savepoint.insert(mediaOrphans).values([row.storageKey, ...row.variants.map(variant => variant.storageKey)].map(storageKey => ({ storageKey }))).onConflictDoNothing()
    })
    deleted++
  }
  return deleted
}
