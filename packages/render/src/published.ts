import type { NodeTree } from '@shadestack/tree'
import type { FontFace, ThemeInput } from '@shadestack/styles'

/*
 * The shapes of a site's pages as the content API gives them (decision 0013): the read models of the plugin that keeps
 * the site (the website plugin, under `/api/v1/content/website/…`), which this package resolves (`resolvePage`). They
 * live here, beside the renderer that reads them, and not in core: core serves a plugin's read models without knowing
 * their shapes, and keeps only the shapes of its own content API (`PublishedMedia`, `PublishedSiteData`,
 * `PublishedPageSummary`, in `@shadestack/core/schema`). The website plugin gives these shapes; every frontend reads
 * them. Everything is resolved on the server: absolute URLs, page links as paths, media inlined.
 */

/** A media library item as the content API gives it (core's `PublishedMedia`): absolute URLs, alt text in the page's language. */
export interface PageMedia {
  id: string
  /** Absolute URL of the original. */
  url: string
  mime: string
  /** Bytes (documents show it next to their link). */
  size?: number | undefined
  width: number
  height: number
  alt: string
  focal: { x: number, y: number } | null
  variants: { width: number, height: number, format: string, url: string }[]
}

/**
 * A library component as a page that uses it gives it to the renderer (editor plan C5): `resolvePage`'s
 * `components[name]`, with `treeId: component-<name>` and the ids of its tree's nodes with local styles (keyed by that
 * tree id, as a page's are by its id). Its `interface` is the tree's `ComponentInterface`.
 */
export interface PublishedComponent {
  tree: NodeTree
  interface: Record<string, unknown>
  defaults: Record<string, unknown>
  variants: Record<string, { classes?: string[] | undefined, props?: Record<string, unknown> | undefined }>
  defaultVariant?: string | undefined
  localStyles: string[]
}

/** SEO with defaults from the site settings already applied. */
export interface PublishedSeo {
  /** Final `<title>`, title template applied. */
  title: string
  description: string
  image: PageMedia | null
  noindex: boolean
  /** Absolute canonical URL. */
  canonical: string
}

/**
 * A header or a footer around a page (the site's header and footer as trees, 30 October 2026): its tree, the ids of
 * its nodes with local styles and its interactions, keyed by `id` as their tree id, as a page's are. Its components,
 * media and links are the page's (`components`, `media`, `links`).
 */
export interface PublishedPart {
  id: string
  tree: NodeTree
  localStyles: string[]
  interactions: unknown
}

export interface PublishedPage {
  id: string
  locale: string
  slug: string
  path: string
  /** The page's path in every visible language, by code (`hreflang` links, the language switch). */
  alternates: Record<string, string>
  title: string
  seo: PublishedSeo
  /** The page's node tree as it was saved (decision 0014), which `resolvePage` resolves. An empty tree for a page with none. */
  tree: NodeTree
  /**
   * The ids of `tree`'s nodes that have local styles (decision 0015), keyed by the page's `id` as their tree id: give
   * them to `resolvePage` (`localStyles: { [id]: … }`), which marks those nodes with `data-shade-style` for the CSS.
   */
  localStyles: string[]
  /**
   * The page's interactions (decision 0015, editor plan C7) as its last publish made them: `PageInteractions` of
   * `@shadestack/interactions`, or null for none. Give them to the renderer (`ShadeTree`'s `interactions`, which reads
   * them again) and their nodes to `resolvePage` (`interactionNodes`, from `pageInteractionNodes`). A preview has the
   * draft's; the editor's canvas none, since the editor plays them there.
   */
  interactions: unknown
  /**
   * The page's own field values in its language, as its tree's bindings read them (`entry.title`, editor plan C4).
   * Give them to `resolvePage` as `entry`.
   */
  entry: Record<string, unknown>
  /**
   * The library components `tree` uses, those they use included, by name (editor plan C5): give them to `resolvePage`
   * as `components` (with `treeId: component-<name>`), and their `localStyles` keyed by that tree id.
   */
  components: Record<string, PublishedComponent>
  /**
   * On the editor's canvas only: `tree` is this component's own (decision 0021, C5), previewed alone with these
   * property values (`resolvePage`'s `component`, `treeId: component-<name>`).
   */
  component?: { name: string, props: Record<string, unknown> } | undefined
  /**
   * On the editor's canvas only: `tree` is this header's or footer's own, previewed alone on the page that hosts it;
   * its local styles are keyed by this tree id (`part-<id>`) instead of the page's `id`.
   */
  part?: string | undefined
  /**
   * The page's header and footer, as the plugin that keeps the site's layout gives them (the website plugin: the
   * page's own pick, else the default, null for none). Render them around `tree` with the same components, media and
   * links. Absent from a plugin that gives none, and on the editor's canvas.
   */
  header?: PublishedPart | null | undefined
  footer?: PublishedPart | null | undefined
  /** Every media item referenced by `tree` or its components' trees (and `seo.image`), keyed by id. */
  media: Record<string, PageMedia>
  /** Path (`/about`) of every page referenced by a `LinkValue` in `tree`, keyed by page id. */
  links: Record<string, string>
  /** An item page (decision 0013): the item its template was built for, which the tree's bindings read as `entry`. */
  item?: { id: string, collection: string, data: Record<string, unknown>, media: Record<string, PageMedia>, links: Record<string, string> } | undefined
  publishedAt: string
  updatedAt: string
}

/**
 * The default header and footer in a language, for a frontend's own pages that are no page of the site (an account
 * page, the not-found page's shell): the website plugin's `/layout`. Render them as a page's (`PublishedPage.header`),
 * with these components, media and links.
 */
export interface PublishedLayout {
  locale: string
  header: PublishedPart | null
  footer: PublishedPart | null
  components: Record<string, PublishedComponent>
  media: Record<string, PageMedia>
  links: Record<string, string>
}

/**
 * What the website plugin adds to the site data (`GET /api/v1/content/site`, its `read.site`) for the theme: its
 * tokens, checked by the plugin's schema, and its web fonts with the address of each file. Both are absent on an
 * instance without the website plugin: SHADE then gives no theme, and the frontend styles itself. Write them with
 * `themeToCss` and `fontFacesCss`.
 */
export interface PublishedTheme {
  theme?: ThemeInput | undefined
  fontFaces?: FontFace[] | undefined
}

/** A data source's item as the renderer's `sources` give it to bindings (`sourceItemType` types it): its fields, `id` and `path`. */
export function sourceItemValue(item: { id: string, data: Readonly<Record<string, unknown>>, path?: string | null | undefined }): Record<string, unknown> {
  return { ...item.data, id: item.id, path: item.path ?? null }
}
