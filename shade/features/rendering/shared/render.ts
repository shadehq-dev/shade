import { getBlock, isBinding, type BlockDefinition, type BlockNode, type BlockProps, type BlockTemplates } from '../../../blocks'
import type { ImageValue, LinkValue } from '../../../fields'
import type { PublishedMedia } from '../../media/shared'
import type { DataItem, DataResult, ItemField } from '../../data/shared'
import type { PublishedForm } from '../../forms/shared'

/** Data every block component needs besides its own props. Built by the site per page. */
export interface RenderContext {
  /** Media referenced by the page, keyed by id (`PublishedPage.media`). */
  media: Record<string, PublishedMedia>
  /** Paths of linked pages, keyed by page id (`PublishedPage.links` merged with `PublishedSiteData.links`). */
  links: Record<string, string>
  /** True on the /preview route: adds `data-block-id` wrappers and shows unknown blocks. */
  preview: boolean
  /**
   * True in the website editor's canvas (decision 0021), with `preview`: the wrappers mark each block as the node it
   * is (`data-shade-node`, as the renderer marks nodes) instead of `data-block-id`.
   */
  edit?: boolean
  /** Items of the page's data blocks (List, Cards) and their item shape, keyed by block id; resolved by the site (0005). */
  data?: Record<string, DataResult>
  /**
   * The user (decision 0006), only for personal blocks, inside their server island (0017); null when
   * nobody is signed in.
   */
  visitor?: { name: string, email: string } | null
  /** Forms of the page's Form blocks, by form id; resolved by the site (decision 0010). */
  forms?: Record<string, PublishedForm>
  /** The page being rendered (forms send it along with their submissions). */
  pageId?: string
  /** The page's language (`nl`, `en`): blocks with built-in text (form labels) use it. */
  locale?: string
  /** The page in every visible language, by code (`PublishedPage.alternates`): the language switcher uses it. */
  alternates?: Record<string, string>
  /** Whether visitors can have accounts: when false, personal blocks render nothing (decision 22). */
  visitorAccounts?: boolean
  /** The account page in the page's language (`/account`, `/en/account`): the Account block links there. */
  accountPath?: string
  /** Blocks built from existing blocks (decision 0007), by type: rendered as these built-in blocks instead. */
  blockTemplates?: BlockTemplates
  /**
   * False inside such a block in the preview: its built-in blocks get no `data-block-id` of their own, so a click
   * selects the block they make up.
   */
  wrap?: boolean
  /**
   * The block that holds the page's one `h1` (its first Hero, `mainHeadingBlock`); other Heroes use `h2`. Unset: every
   * Hero is an `h1`.
   */
  headingBlockId?: string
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
 * Turns a LinkValue into anchor attributes. Entry links resolve through `context.links` (by the entry's id);
 * an entry link whose target is not public resolves to `null` (render the label without a link).
 */
export function resolveLink(link: LinkValue | null | undefined, context: RenderContext): ResolvedLink | null {
  if (!link) return null
  let href: string
  if (link.kind === 'entry') {
    const path = context.links[link.id]
    if (path === undefined) return null
    href = link.anchor ? `${path}#${link.anchor}` : path
  } else {
    href = link.url
  }
  return link.newTab ? { href, target: '_blank', rel: 'noopener noreferrer' } : { href }
}

/** The media item for an ImageValue, or `null` when unset or missing from the page's media map. */
export function resolveImage(image: ImageValue | null | undefined, context: RenderContext): PublishedMedia | null {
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

/**
 * An item field's value as text, in the page's language: option labels for choices, formatted numbers and dates,
 * yes/no. Null for empty values and for values that are not text (images and rich text are rendered as such).
 */
export function displayValue(value: unknown, field: ItemField | undefined, locale = 'nl'): string | null {
  if (value === null || value === undefined || value === '') return null
  switch (field?.kind) {
    case 'select':
      return field.options?.find(option => option.value === value)?.label ?? String(value)
    case 'toggle':
      return value ? (locale === 'nl' ? 'Ja' : 'Yes') : (locale === 'nl' ? 'Nee' : 'No')
    case 'number':
      return typeof value === 'number' ? new Intl.NumberFormat(locale).format(value) : String(value)
    case 'date': {
      const date = new Date(field.time ? String(value) : `${String(value)}T00:00:00Z`)
      if (Number.isNaN(date.getTime())) return String(value)
      return new Intl.DateTimeFormat(locale, field.time ? { dateStyle: 'long', timeStyle: 'short' } : { dateStyle: 'long', timeZone: 'UTC' }).format(date)
    }
    default:
      return typeof value === 'string' || typeof value === 'number' ? String(value) : null
  }
}

/**
 * An item template page's blocks filled in for its item (decision 0013): like `bindItem`, but the blocks inside a
 * List keep their bindings, which belong to the List's own items.
 */
export function bindTemplate(nodes: readonly BlockNode[], item: Pick<DataItem, 'data'>): BlockNode[] {
  return nodes.map((node) => {
    const props = Object.fromEntries(Object.entries(node.props).map(([name, value]) => [name, isBinding(value) ? item.data[value.bind] ?? null : value]))
    const children = node.children && !getBlock(node.type)?.itemTemplate ? bindTemplate(node.children, item) : node.children
    return { ...node, props, ...(children ? { children } : {}) }
  })
}

/**
 * The block whose heading is the page's `h1`: its first Hero, looking inside layout blocks too, or null when it has
 * none (the site then gives the page an `h1` of its own, for screen readers).
 */
export function mainHeadingBlock(nodes: readonly BlockNode[]): string | null {
  for (const node of nodes) {
    if (node.type === 'hero') return node.id
    const inner = node.children ? mainHeadingBlock(node.children) : null
    if (inner) return inner
  }
  return null
}

/** The render context for one item: the page's media and links plus the item's own. */
export function itemContext(context: RenderContext, item: DataItem): RenderContext {
  return { ...context, media: { ...context.media, ...item.media }, links: { ...context.links, ...item.links } }
}
