import type { BlockNode } from './types'
import type { ImageValue, LinkValue } from '../features/entries/shared/values'
import type { PublicMedia } from '../features/publishing/shared/public'
import type { BlockDefinition, BlockProps } from './define'

/** Data every block component needs besides its own props. Built by the site per page. */
export interface RenderContext {
  /** Media referenced by the page, keyed by id (`PublicPage.media`). */
  media: Record<string, PublicMedia>
  /** Paths of linked pages, keyed by page id (`PublicPage.links` merged with `PublicSiteData.links`). */
  links: Record<string, string>
  /** True on the /preview route: adds `data-block-id` wrappers and shows unknown blocks. */
  preview: boolean
}

type VariantOf<D> = D extends BlockDefinition<infer _P, infer V> ? V : string

/** Props of an Astro block component: `type Props = BlockComponentProps<typeof hero>`. */
export interface BlockComponentProps<D extends BlockDefinition> {
  id: string
  variant: VariantOf<D>
  props: BlockProps<D>
  children: BlockNode[]
  context: RenderContext
}

export interface ResolvedLink {
  href: string
  target?: '_blank'
  rel?: string
}

/**
 * Turns a LinkValue into anchor attributes. Page links resolve through `context.links`;
 * a page link whose target is not published resolves to `null` (render the label without a link).
 */
export function resolveLink(link: LinkValue | null | undefined, context: RenderContext): ResolvedLink | null {
  if (!link) return null
  let href: string
  if (link.kind === 'page') {
    const path = context.links[link.pageId]
    if (path === undefined) return null
    href = link.anchor ? `${path}#${link.anchor}` : path
  } else {
    href = link.url
  }
  return link.newTab ? { href, target: '_blank', rel: 'noopener noreferrer' } : { href }
}

/** The media item for an ImageValue, or `null` when unset or missing from the page's media map. */
export function resolveImage(image: ImageValue | null | undefined, context: RenderContext): PublicMedia | null {
  if (!image) return null
  return context.media[image.mediaId] ?? null
}
