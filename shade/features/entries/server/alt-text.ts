import { inArray } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { ValidationIssue } from '../../../kernel/common.ts'
import { media as mediaTable } from '../../media/server/index.ts'
import type { References } from './refs.ts'

/** Publishing rule: every image needs alt text (and must still exist). Issues name the file. */
export async function altTextIssues(db: DbOrTx, refs: References): Promise<ValidationIssue[]> {
  const images = refs.media.filter(ref => ref.image)
  if (!images.length) return []
  const rows = await db
    .select({ id: mediaTable.id, filename: mediaTable.filename, alt: mediaTable.alt, mime: mediaTable.mime })
    .from(mediaTable)
    .where(inArray(mediaTable.id, [...new Set(images.map(ref => ref.id))]))
  const byId = new Map(rows.map(row => [row.id, row]))
  const issues: ValidationIssue[] = []
  for (const ref of images) {
    const media = byId.get(ref.id)
    if (!media) issues.push({ path: `data.${ref.path}`, message: 'This image no longer exists in the media library', key: 'entries.errors.imageGone' })
    else if (media.mime.startsWith('image/') && !media.alt.trim()) {
      issues.push({ path: `data.${ref.path}`, message: `Image "${media.filename}" needs alt text before publishing` })
    }
  }
  return issues
}
