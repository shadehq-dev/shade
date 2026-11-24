import type { ImageValue, LinkValue } from '../../../fields/index.ts'
import type { PublishedMedia } from '../../media/shared/index.ts'

/*
 * Links and images of the layout (navigation, footer, theme) as a frontend shows them (decision 0017): an entry link
 * by the path the read API gives for it, a media library image by the page's or site's media. Pages themselves are
 * node trees, which `@shadestack/render` resolves.
 */

/** What resolving needs: the paths of linked entries by id, and media items by id. */
export interface SiteValues {
  links: Record<string, string>
  media: Record<string, PublishedMedia>
}

export interface ResolvedLink {
  href: string
  target?: '_blank'
  rel?: string
}

/**
 * Turns a LinkValue into anchor attributes. Entry links resolve through `links` (by the entry's id); an entry link whose
 * target is not public resolves to `null` (render the label without a link).
 */
export function resolveLink(link: LinkValue | null | undefined, values: Pick<SiteValues, 'links'>): ResolvedLink | null {
  if (!link) return null
  let href: string
  if (link.kind === 'entry') {
    const path = values.links[link.id]
    if (path === undefined) return null
    href = link.anchor ? `${path}#${link.anchor}` : path
  } else {
    href = link.url
  }
  return link.newTab ? { href, target: '_blank', rel: 'noopener noreferrer' } : { href }
}

/** The media item for an ImageValue, or `null` when unset or missing from `media`. */
export function resolveImage(image: ImageValue | null | undefined, values: Pick<SiteValues, 'media'>): PublishedMedia | null {
  if (!image) return null
  return values.media[image.mediaId] ?? null
}
