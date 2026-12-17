import { and, asc, gt, inArray, isNull } from 'drizzle-orm'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { media, mediaLocales } from './media.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The media library in an instance's export (decision 0007 point 11.2), a page at a time: each original's details, with
 * the key the caller reads the file by; what is in the trash is left out (decision 0008 point 14). An allow-list: the variants are left out (they can be made again, point 3),
 * and a column added later is out until someone adds it here. No permission check: the export checked
 * `instance.export` and reads in its snapshot.
 */

const PAGE = 500

interface ExportedMedia {
  id: string
  filename: string
  type: string
  /** The original's size in bytes. */
  size: number
  width: number
  height: number
  /** The alt text by language code: the default language's and every translation. */
  alt: Record<string, string>
  createdAt: string
}

/** Every original, by id, with its storage key (not part of the export: where its file is read from). */
export async function* exportedMedia(ctx: DataContext, defaultLanguage: string): AsyncGenerator<{ media: ExportedMedia, storageKey: string }> {
  let after: string | null = null
  for (;;) {
    const cursor: string | null = after
    const rows = await db(ctx).select({ id: media.id, filename: media.filename, storageKey: media.storageKey, mime: media.mime, size: media.size, width: media.width, height: media.height, alt: media.alt, createdAt: media.createdAt })
      .from(media).where(and(cursor === null ? undefined : gt(media.id, cursor), isNull(media.deletedAt))).orderBy(asc(media.id)).limit(PAGE)
    const locales = rows.length ? await db(ctx).select({ parentId: mediaLocales.parentId, locale: mediaLocales.locale, alt: mediaLocales.alt }).from(mediaLocales).where(inArray(mediaLocales.parentId, rows.map(row => row.id))) : []
    const translated = new Map<string, Record<string, string>>()
    for (const row of locales) translated.set(row.parentId, { ...translated.get(row.parentId), [row.locale]: row.alt })
    for (const row of rows) {
      yield {
        storageKey: row.storageKey,
        media: { id: row.id, filename: row.filename, type: row.mime, size: row.size, width: row.width, height: row.height, alt: { [defaultLanguage]: row.alt, ...translated.get(row.id) }, createdAt: toIso(row.createdAt) }
      }
    }
    if (rows.length < PAGE) return
    after = rows.at(-1)!.id
  }
}
