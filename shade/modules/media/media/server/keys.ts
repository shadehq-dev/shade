import { gt } from 'drizzle-orm'
import { media } from './media.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/** How many media rows are read at a time: a library of many thousands is never held whole. */
const PAGE = 1000

/**
 * The storage keys the media table points at: every original and each of its generated variants (decision 0007 point 9.2:
 * a backup of an instance with S3 media records them). Read in pages by key, so the order is stable and memory is one
 * page. No permission check: the backup engine's own read, in its snapshot.
 */
export async function* mediaStorageKeys(ctx: DataContext): AsyncGenerator<string> {
  let after: string | null = null
  for (;;) {
    const rows: { storageKey: string, variants: { storageKey: string }[] }[] = await db(ctx).select({ storageKey: media.storageKey, variants: media.variants }).from(media)
      .where(after === null ? undefined : gt(media.storageKey, after)).orderBy(media.storageKey).limit(PAGE)
    for (const row of rows) {
      yield row.storageKey
      for (const variant of row.variants) yield variant.storageKey
    }
    if (rows.length < PAGE) return
    after = rows.at(-1)!.storageKey
  }
}
