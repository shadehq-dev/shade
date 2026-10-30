import { NodeTree } from '@shadestack/tree'
import * as z from 'zod'
import { PublishedConsentCategory } from '../../consent/shared/consent'
import { Id, Slug, Timestamp } from '../../../kernel/common'
import { ContentSources } from '../../../kernel/content-sources'
import { FooterContent, NavigationContent } from './layout'
import { PublishedMedia } from '../../media/shared'
import { DEFAULT_THEME, PublishedSettings, ThemeTokens } from '../../settings/shared'
import { PublishedPageSummary } from '../../paths/shared'
import { PreviewLink, PreviewTokenPayload } from '../../preview/shared'

/*
 * Shapes of the public read API (`/api/v1/content/*`), consumed by @shadestack/sdk, the framework packages and the Astro
 * site. Everything is resolved server-side: absolute URLs, page links as paths, media inlined. Core keeps the shapes
 * SHADE's renderers read (decision 0013); a page, the layout and the theme are the website plugin's read models, which
 * give them through the read API's manifest part.
 */

// Media as the public API serves it is media's own shape.
export { PublishedMedia }

/**
 * A library component as a page that uses it gives it to the renderer (editor plan C5): `resolvePage`'s
 * `components[name]`, with `treeId: component-<name>` and the ids of its tree's nodes with local styles (keyed by that
 * tree id, as a page's are by its id). Its `interface` is the tree's `ComponentInterface`.
 */
export const PublishedComponent = z.object({
  tree: NodeTree,
  interface: z.record(z.string(), z.unknown()),
  defaults: z.record(z.string(), z.unknown()),
  variants: z.record(z.string(), z.object({ classes: z.array(z.string()).optional(), props: z.record(z.string(), z.unknown()).optional() })),
  defaultVariant: z.string().optional(),
  localStyles: z.array(z.string().max(64))
})
export type PublishedComponent = z.infer<typeof PublishedComponent>

/** SEO with defaults from the site settings already applied. */
export const PublishedSeo = z.object({
  /** Final `<title>`, title template applied. */
  title: z.string(),
  description: z.string(),
  image: PublishedMedia.nullable(),
  noindex: z.boolean(),
  /** Absolute canonical URL. */
  canonical: z.url()
})
export type PublishedSeo = z.infer<typeof PublishedSeo>

/**
 * A header or a footer around a page (the site's header and footer as trees, 30 October 2026): its tree, the ids of
 * its nodes with local styles and its interactions, keyed by `id` as their tree id, as a page's are. Its components,
 * media and links are the page's (`components`, `media`, `links`).
 */
export const PublishedPart = z.object({
  id: z.string().max(64),
  tree: NodeTree,
  localStyles: z.array(z.string().max(64)),
  interactions: z.unknown()
})
export type PublishedPart = z.infer<typeof PublishedPart>

export const PublishedPage = z.object({
  id: Id,
  locale: z.string(),
  slug: Slug,
  path: z.string(),
  /** The page's path in every visible language, by code (`hreflang` links, the language switch). */
  alternates: z.record(z.string(), z.string()),
  title: z.string(),
  seo: PublishedSeo,
  /**
   * The page's node tree as it was saved (decision 0014): elements and text, which `@shadestack/render` resolves
   * (`resolvePage`). An empty tree for a page with none.
   */
  tree: NodeTree,
  /**
   * The ids of `tree`'s nodes that have local styles (decision 0015), keyed by the page's `id` as their tree id: give
   * them to `resolvePage` (`localStyles: { [id]: … }`), which marks those nodes with `data-shade-style` for the CSS.
   */
  localStyles: z.array(z.string().max(64)),
  /**
   * The page's interactions (decision 0015, editor plan C7) as its last publish made them: `PageInteractions` of
   * `@shadestack/interactions`, or null for none. Give them to the renderer (`ShadeTree`'s `interactions`, which reads
   * them again) and their nodes to `resolvePage` (`interactionNodes`, from `pageInteractionNodes`). A preview has the
   * draft's; the editor's canvas none, since the editor plays them there.
   */
  interactions: z.unknown(),
  /**
   * The page's own field values in its language, as its tree's bindings read them (`entry.title`, editor plan C4):
   * the fields `fieldExpressionType` types, without its trees. Give them to `resolvePage` as `entry`.
   */
  entry: z.record(z.string(), z.unknown()),
  /**
   * The library components `tree` uses, those they use included, by name (editor plan C5): give them to `resolvePage`
   * as `components` (with `treeId: component-<name>`), and their `localStyles` keyed by that tree id.
   */
  components: z.record(z.string(), PublishedComponent),
  /**
   * On the editor's canvas only: `tree` is this component's own (decision 0021, C5), previewed alone with these
   * property values (`resolvePage`'s `component`, `treeId: component-<name>`).
   */
  component: z.object({ name: z.string(), props: z.record(z.string(), z.unknown()) }).optional(),
  /**
   * On the editor's canvas only: `tree` is this header's or footer's own, previewed alone on the page that hosts it;
   * its local styles are keyed by this tree id (`part-<id>`) instead of the page's `id`.
   */
  part: z.string().max(64).optional(),
  /**
   * The page's header and footer, as the plugin that keeps the site's layout gives them (the website plugin: the
   * page's own pick, else the default, null for none). Render them around `tree` with the same components, media and
   * links. Absent from a plugin that gives none, and on the editor's canvas.
   */
  header: PublishedPart.nullable().optional(),
  footer: PublishedPart.nullable().optional(),
  /** Every media item referenced by `tree` or its components' trees (and `seo.image`), keyed by id. */
  media: z.record(Id, PublishedMedia),
  /** Path (`/about`) of every page referenced by a `LinkValue` in `tree`, keyed by page id. */
  links: z.record(Id, z.string()),
  /**
   * An item page (decision 0013): the item its template was built for, which the tree's bindings read as `entry`.
   */
  item: z.object({ id: z.string(), collection: z.string(), data: z.record(z.string(), z.unknown()), media: z.record(Id, PublishedMedia), links: z.record(Id, z.string()) }).optional(),
  publishedAt: Timestamp,
  updatedAt: Timestamp
})
export type PublishedPage = z.infer<typeof PublishedPage>

/**
 * The default header and footer in a language, for a frontend's own pages that are no page of the site (an account
 * page, the not-found page's shell): the website plugin's `/layout`. Render them as a page's (`PublishedPage.header`),
 * with these components, media and links.
 */
export const PublishedLayout = z.object({
  locale: z.string(),
  header: PublishedPart.nullable(),
  footer: PublishedPart.nullable(),
  components: z.record(z.string(), PublishedComponent),
  media: z.record(Id, PublishedMedia),
  links: z.record(Id, z.string())
})
export type PublishedLayout = z.infer<typeof PublishedLayout>

export { PreviewLink, PreviewTokenPayload, PublishedPageSummary, PublishedSettings }

/**
 * Everything the site layout needs, fetched once per build. `theme`, `fontFaces`, `navigation`, `footer` and `links`
 * are given by the plugin that keeps them (the website plugin, `read.site`); without it they are the defaults.
 */
export const PublishedSiteData = z.object({
  /** The language navigation and footer are in. */
  locale: z.string(),
  /** Settings; `languages.others` lists only the visible languages. */
  settings: PublishedSettings,
  theme: ThemeTokens.default(DEFAULT_THEME),
  /** The theme's web fonts with the address of each file (`fontFacesCss`). */
  fontFaces: z.array(z.object({ family: z.string(), url: z.string(), weight: z.enum(['variable', 'normal', 'bold']), style: z.enum(['normal', 'italic']) })).default([]),
  navigation: NavigationContent.default({ items: [], cta: null }),
  footer: FooterContent.default({ columns: [], social: [], copyright: '' }),
  /** Paths of pages linked from navigation/footer, keyed by page id. */
  links: z.record(Id, z.string()).default({}),
  /** The installed plugins that are on: the layout renders their site parts' `head` (decision 0009). */
  plugins: z.array(z.string()).default([]),
  /** What switched-on plugins need consent for (decision 0018); the layout shows the banner only when not empty. */
  consent: z.array(PublishedConsentCategory).default([]),
  /** Outside hosts switched-on plugins' site parts load from, for the page's Content-Security-Policy. */
  contentSources: ContentSources.default({}),
  /** Whether visitors can have accounts (decision 0006): without them a server island's visitor is never signed in. */
  visitorAccounts: z.boolean().default(false)
})
export type PublishedSiteData = z.infer<typeof PublishedSiteData>
