import type { ImageValue } from '../../../content/fields/index.ts'
import type { PublishedMedia } from '../../../media/media/shared/index.ts'

/*
 * Links and images of the layout (navigation, footer, theme) as a frontend shows them (decision 0016): an entry link
 * by the path the read API gives for it, a media library image by the page's or site's media. Pages themselves are
 * node trees, which `@shadestack/render` resolves.
 */

/** What resolving needs: the paths of linked entries by id, and media items by id. */
export interface SiteValues {
  links: Record<string, string>
  media: Record<string, PublishedMedia>
}

/** The media item for an ImageValue, or `null` when unset or missing from `media`. */
export function resolveImage(image: ImageValue | null | undefined, values: Pick<SiteValues, 'media'>): PublishedMedia | null {
  if (!image) return null
  return values.media[image.mediaId] ?? null
}
