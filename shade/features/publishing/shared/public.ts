import * as z from 'zod'
import { BlockTree } from '../../../blocks/types'
import { PublicConsentCategory } from '../../consent/shared/consent'
import { Id, Slug, Timestamp } from '../../../platform/common'
import { ContentSources } from '../../../platform/content-sources'
import { FooterContent, NavigationContent } from '../../layout/shared/layout'
import { FocalPoint, VariantFormat } from '../../media/shared/media'
import { SiteSettings } from '../../settings/shared/settings'
import { ThemeTokens } from '../../settings/shared/theme'

/*
 * Shapes of the public read API (`/api/v1/public/*`), consumed by @shadecms/sdk and the Astro site.
 * Everything is resolved server-side: absolute URLs, page links as paths, media inlined.
 */

export const PublicMedia = z.object({
  id: Id,
  /** Absolute URL of the original. */
  url: z.url(),
  mime: z.string(),
  /** Bytes (documents show it next to their link). */
  size: z.number().int().optional(),
  width: z.number().int(),
  height: z.number().int(),
  alt: z.string(),
  focal: FocalPoint.nullable(),
  variants: z.array(z.object({
    width: z.number().int(),
    height: z.number().int(),
    format: VariantFormat,
    url: z.url()
  }))
})
export type PublicMedia = z.infer<typeof PublicMedia>

/** SEO with defaults from the site settings already applied. */
export const PublicSeo = z.object({
  /** Final `<title>`, title template applied. */
  title: z.string(),
  description: z.string(),
  image: PublicMedia.nullable(),
  noindex: z.boolean(),
  /** Absolute canonical URL. */
  canonical: z.url()
})
export type PublicSeo = z.infer<typeof PublicSeo>

/** One published page in one of the site's visible languages (a page in three languages is three summaries). */
export const PublicPageSummary = z.object({
  id: Id,
  /** Language code. */
  locale: z.string(),
  /** The slug in that language (the default language's slug when it was not translated). */
  slug: Slug,
  /** Site path: `/about` in the default language, `/en/about` in others; `/` and `/en` for the home page. */
  path: z.string(),
  title: z.string(),
  noindex: z.boolean(),
  publishedAt: Timestamp,
  updatedAt: Timestamp
})
export type PublicPageSummary = z.infer<typeof PublicPageSummary>

export const PublicPage = z.object({
  id: Id,
  locale: z.string(),
  slug: Slug,
  path: z.string(),
  /** The page's path in every visible language, by code (`hreflang` links, the language switch). */
  alternates: z.record(z.string(), z.string()),
  title: z.string(),
  seo: PublicSeo,
  content: BlockTree,
  /** Every media item referenced by `content` (and `seo.image`), keyed by id. */
  media: z.record(Id, PublicMedia),
  /** Path (`/about`) of every page referenced by a `LinkValue` in `content`, keyed by page id. */
  links: z.record(Id, z.string()),
  /**
   * An item page (decision 0013): the item its template was built for. `content` already shows it; the
   * editor's live preview binds unsaved template content to it.
   */
  item: z.object({ id: z.string(), collection: z.string(), data: z.record(z.string(), z.unknown()), media: z.record(Id, PublicMedia), links: z.record(Id, z.string()) }).optional(),
  publishedAt: Timestamp,
  updatedAt: Timestamp
})
export type PublicPage = z.infer<typeof PublicPage>

/** Settings safe to expose publicly (no deploy webhook). */
export const PublicSettings = SiteSettings.omit({ deployWebhookUrl: true, defaultSeo: true, translations: true })
export type PublicSettings = z.infer<typeof PublicSettings>

/** Everything the site layout needs, fetched once per build. */
export const PublicSiteData = z.object({
  /** The language navigation and footer are in. */
  locale: z.string(),
  /** Settings; `languages.others` lists only the visible languages. */
  settings: PublicSettings,
  theme: ThemeTokens,
  /** The theme's web fonts with the address of each file (`fontFacesCss`). */
  fontFaces: z.array(z.object({ family: z.string(), url: z.string(), weight: z.enum(['variable', 'normal', 'bold']), style: z.enum(['normal', 'italic']) })).default([]),
  navigation: NavigationContent,
  footer: FooterContent,
  /** Paths of pages linked from navigation/footer, keyed by page id. */
  links: z.record(Id, z.string()),
  /** Whether the site counts page views (decision 0012): the layout includes the analytics script. */
  analytics: z.boolean(),
  /** What switched-on plugins need consent for (decision 0027); the layout shows the banner only when not empty. */
  consent: z.array(PublicConsentCategory).default([]),
  /** Outside hosts switched-on plugins' site parts load from, for the page's Content-Security-Policy. */
  contentSources: ContentSources.default({}),
  /** The client's own CSS (decision 0018), written after the theme and the blocks' styles; empty when there is none. */
  clientCss: z.string().default(''),
  /** Whether visitors can have accounts (decision 0016): without them personal blocks (the Account block) render nothing. */
  visitorAccounts: z.boolean().default(false),
  /**
   * Blocks built from existing blocks (uploaded plugins that are on, decision 0040), by type: the built-in blocks the
   * site renders instead, with the block's values filled in (`expandTemplate`).
   */
  blockTemplates: z.record(z.string(), BlockTree).default({})
})
export type PublicSiteData = z.infer<typeof PublicSiteData>

/** Payload inside a signed preview token. */
export const PreviewTokenPayload = z.object({
  pageId: Id,
  versionId: Id,
  /** Language to preview; missing for the default language. Hidden languages can be previewed. */
  locale: z.string().max(10).optional(),
  /** Expiry, seconds since epoch. */
  exp: z.number().int()
})
export type PreviewTokenPayload = z.infer<typeof PreviewTokenPayload>

export const PreviewLink = z.object({
  token: z.string(),
  /** `${siteUrl}/preview?token=…` */
  url: z.url(),
  expiresAt: Timestamp
})
export type PreviewLink = z.infer<typeof PreviewLink>
