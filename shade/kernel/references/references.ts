import { and, eq, inArray } from 'drizzle-orm'
import type { DbOrTx } from '../db/index.ts'
import { createRegistry } from '../registry.ts'
import type { DataContext } from '../data/module-data.ts'
import { kernelData } from '../data/module-data.ts'
import { references } from './references.sql.ts'
import { db } from './data.ts'

/*
 * The references part, in the kernel since RS5f (decision 0003, decision 0008 point 9 as amended): two things.
 *
 * 1. "Who uses this?" (decision 0003): a part low on the map sometimes has to know what refers to its data: media,
 *    which entries use an image; settings, whether there is any content before the default language may change. The
 *    parts that hold those references (entries, for every collection, modules' own included) sit above them, so they
 *    answer here: each registers its answer when it loads, and the asking part reads them all without importing the
 *    answering one. Registering a name again replaces its answer (a module evaluated again in development). The
 *    entries' answer reads the references index below, so it costs one lookup.
 *
 * 2. The references index (the `references` table, kernel-owned): every reference a stored value holds, written in
 *    the write's own transaction by the part that writes the value (`writeReferences`), so asking who refers to
 *    something is a lookup on `to_entity`/`to_id` instead of a scan of every collection. The writers pass the references
 *    their fields hold; this file only stores and reads them, and runs every statement as the kernel.
 */

/**
 * What uses a media item: an entry (in its working copy, `latest`, its published version, or both), or the site's
 * settings (the default social image), each answered by the part that keeps it.
 */
export interface MediaUser {
  /** Default `entry`. */
  kind?: 'entry' | 'settings'
  /** The entry's collection; null for the settings. */
  collection: string | null
  id: string
  title: string
  in: ('latest' | 'published')[]
  /** Field paths holding the reference. */
  locations: string[]
  /**
   * The entry is in the trash (decision 0008 point 14): it doesn't keep the item out of the trash, but does keep it from
   * being deleted forever.
   */
  trashed?: true
}

const mediaUsers = createRegistry<(db: DbOrTx, mediaId: string) => Promise<MediaUser[]>>('media users answer')

/** Adds an answer to "which entries use this media item?". */
export function registerMediaUsers(name: string, find: (db: DbOrTx, mediaId: string) => Promise<MediaUser[]>): void {
  mediaUsers.register(name, find)
}

/** Every registered answer's media users, in registration order. */
export async function findMediaUsers(ctx: DataContext, mediaId: string): Promise<MediaUser[]> {
  const accounts: MediaUser[] = []
  for (const find of mediaUsers.values()) accounts.push(...await find(db(ctx), mediaId))
  return accounts
}

const contentChecks = createRegistry<(db: DbOrTx) => Promise<boolean>>('content check')

/** Adds an answer to "is there any content?" (stored entries, whatever their language). */
export function registerContentCheck(name: string, check: (db: DbOrTx) => Promise<boolean>): void {
  contentChecks.register(name, check)
}

/** Whether any registered check finds content. */
export async function hasContent(ctx: DataContext): Promise<boolean> {
  for (const check of contentChecks.values()) if (await check(db(ctx))) return true
  return false
}

/** The names of the registered answers, for checking that SHADE's own are there once it has loaded. */
export function referenceSources(): { mediaUsers: string[], contentChecks: string[] } {
  return { mediaUsers: mediaUsers.names(), contentChecks: contentChecks.names() }
}

// ─── the references index ─────────────────────────────────────────────────────────────────────────────

/** Whose copy holds a reference: the working copy or the published version. */
export type ReferenceState = 'latest' | 'published'

/** One reference to store: the field path and the referred row. */
export interface ReferenceInput {
  fieldPath: string
  toEntity: string
  toId: string
}

/** One indexed reference, as the table holds it. */
export interface ReferenceRow extends ReferenceInput {
  fromEntity: string
  fromId: string
  state: ReferenceState
}

/**
 * Replaces `from`'s references in `state` with `rows`, in the caller's transaction (the statements run as the
 * kernel). The caller — the write of the value that holds the references — computes `rows` from its referring fields.
 */
export async function writeReferences(tx: DbOrTx, from: { entity: string, id: string }, state: ReferenceState, rows: readonly ReferenceInput[]): Promise<void> {
  const asKernel = kernelData.db({ db: tx })
  await asKernel.delete(references).where(and(eq(references.fromEntity, from.entity), eq(references.fromId, from.id), eq(references.state, state)))
  const seen = new Set<string>()
  const values: ReferenceRow[] = []
  for (const row of rows) {
    const key = `${row.fieldPath}${row.toEntity}${row.toId}`
    if (seen.has(key)) continue
    seen.add(key)
    values.push({ fromEntity: from.entity, fromId: from.id, fieldPath: row.fieldPath, toEntity: row.toEntity, toId: row.toId, state })
  }
  if (values.length) await asKernel.insert(references).values(values)
}

/**
 * Removes `id`'s references of `entity` — one `state`'s, or every state when `state` is left out (the row is being
 * deleted forever).
 */
export async function deleteReferences(tx: DbOrTx, entity: string, id: string, state?: ReferenceState): Promise<void> {
  const asKernel = kernelData.db({ db: tx })
  const conditions = [eq(references.fromEntity, entity), eq(references.fromId, id)]
  if (state) conditions.push(eq(references.state, state))
  await asKernel.delete(references).where(and(...conditions))
}

/** Every indexed reference to `toId` of `toEntity`, in no particular order. */
export async function referrersOf(tx: DbOrTx, toEntity: string, toId: string): Promise<ReferenceRow[]> {
  const asKernel = kernelData.db({ db: tx })
  return await asKernel.select().from(references).where(and(eq(references.toEntity, toEntity), eq(references.toId, toId))) as ReferenceRow[]
}

/** Of `ids` of `toEntity`, the ones nothing refers to (the query behind "unused media"). */
export async function unreferencedOf(tx: DbOrTx, toEntity: string, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const asKernel = kernelData.db({ db: tx })
  const rows = await asKernel.select({ toId: references.toId }).from(references).where(and(eq(references.toEntity, toEntity), inArray(references.toId, [...ids])))
  const used = new Set(rows.map(row => row.toId))
  return new Set(ids.filter(id => !used.has(id)))
}
