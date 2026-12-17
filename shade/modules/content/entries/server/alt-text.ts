import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { ValidationIssue } from '../../../../kernel/common.ts'
import { mediaBriefsOf } from '../../../../modules/media/media/server/index.ts'
import type { References } from './refs.ts'

/** Publishing rule: every image needs alt text (and must still exist). Issues name the file. */
export async function altTextIssues(db: DbOrTx, refs: References): Promise<ValidationIssue[]> {
  const images = refs.media.filter(ref => ref.image)
  if (!images.length) return []
  const byId = await mediaBriefsOf({ db }, images.map(ref => ref.id))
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
