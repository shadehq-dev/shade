import { isBinding, type BlockNode } from './types'
import type { ImageValue, LinkValue } from '../features/entries/shared/values'
import type { PublicMedia } from '../features/publishing/shared/public'
import type { DataItem } from '../features/data/shared/sources'
import type { BlockDefinition, BlockProps } from './define'

/** Data every block component needs besides its own props. Built by the site per page. */
export interface RenderContext {
  /** Media referenced by the page, keyed by id (`PublicPage.media`). */
  media: Record<string, PublicMedia>
  /** Paths of linked pages, keyed by page id (`PublicPage.links` merged with `PublicSiteData.links`). */
  links: Record<string, string>
  /** True on the /preview route: adds `data-block-id` wrappers and shows unknown blocks. */
  preview: boolean
  /** Items of the page's data blocks (List), keyed by block id; resolved by the site (decision 0013). */
  data?: Record<string, DataItem[]>
  /** The page being rendered (forms send it along with their submissions). */
  pageId?: string
  /** The page's language (`nl`, `en`): blocks with built-in text (form labels) use it. */
  locale?: string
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

/**
 * The item template of a data block filled in for one item: every bound prop (`{ bind: 'name' }`) gets the item's
 * field value (absent fields become null). Children are filled in too; ids stay (the preview selects the template).
 */
export function bindItem(nodes: readonly BlockNode[], item: DataItem): BlockNode[] {
  return nodes.map((node) => {
    const props = Object.fromEntries(Object.entries(node.props).map(([name, value]) => [name, isBinding(value) ? item.data[value.bind] ?? null : value]))
    return { ...node, props, ...(node.children ? { children: bindItem(node.children, item) } : {}) }
  })
}

/** The render context for one item: the page's media and links plus the item's own. */
export function itemContext(context: RenderContext, item: DataItem): RenderContext {
  return { ...context, media: { ...context.media, ...item.media }, links: { ...context.links, ...item.links } }
}
