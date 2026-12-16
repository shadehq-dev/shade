import { and, inArray, isNull } from 'drizzle-orm'
import { media } from './media.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * What other parts ask the library about files they hold references to (decision 0003, point 20.2): whether they still
 * exist, and their name, type and alt text for the check a save or a publish makes. Read with a database alone, for
 * checks that hold for whoever saves; every caller checks its own permission first.
 */

/** What a check needs to know about a file in the library. */
interface MediaBrief {
  id: string
  filename: string
  mime: string
  alt: string
}

/** The files among `ids`, by id; an id that is no file (deleted, never one) is not in the map. One query, any number of ids. */
export async function mediaBriefsOf(ctx: DataContext, ids: readonly string[]): Promise<Map<string, MediaBrief>> {
  const wanted = [...new Set(ids)]
  if (!wanted.length) return new Map()
  // In a save's transaction the items found are held (`FOR KEY SHARE`) until it commits: a delete waits for it, then
  // sees the new use. Field columns have their foreign key; trees, JSON and modules' references have only this.
  const rows = await db(ctx).select({ id: media.id, filename: media.filename, mime: media.mime, alt: media.alt }).from(media).where(and(inArray(media.id, wanted), isNull(media.deletedAt))).for('key share')
  return new Map(rows.map(row => [row.id, row]))
}

/**
 * The files of the library (not in the trash) named each of `names` (their file name as uploaded, sanitised), by name:
 * for an import that names a file instead of giving its id (decision 0008 point 15). A name may have several files.
 */
export async function mediaIdsByFilename(ctx: DataContext, names: readonly string[]): Promise<Map<string, string[]>> {
  const wanted = [...new Set(names)]
  const found = new Map<string, string[]>()
  if (!wanted.length) return found
  const rows = await db(ctx).select({ id: media.id, filename: media.filename }).from(media).where(and(inArray(media.filename, wanted), isNull(media.deletedAt)))
  for (const row of rows) found.set(row.filename, [...found.get(row.filename) ?? [], row.id])
  return found
}
