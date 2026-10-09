import * as z from 'zod'
import { BlockTree } from '../../../blocks/types'
import { Id, Slug, Timestamp } from '../../../platform/common'
import { FooterContent, NavigationContent } from '../../layout/shared/layout'
import { FocalPoint, VariantFormat } from '../../media/shared/media'
import { SiteSettings } from '../../settings/shared/settings'
import { ThemeTokens } from '../../settings/shared/theme'

/*
 * Shapes of the public read API (`/api/public/*`), consumed by @shadecms/sdk and the Astro site.
 * Everything is resolved server-side: absolute URLs, page links as paths, media inlined.
 */

export const PublicMedia = z.object({
  id: Id,
  /** Absolute URL of the original. */
  url: z.url(),
  mime: z.string(),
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

export const PublicPageSummary = z.object({
  id: Id,
  slug: Slug,
  title: z.string(),
  noindex: z.boolean(),
  publishedAt: Timestamp,
  updatedAt: Timestamp
})
export type PublicPageSummary = z.infer<typeof PublicPageSummary>

export const PublicPage = z.object({
  id: Id,
  slug: Slug,
  title: z.string(),
  seo: PublicSeo,
  content: BlockTree,
  /** Every media item referenced by `content` (and `seo.image`), keyed by id. */
  media: z.record(Id, PublicMedia),
  /** Path (`/about`) of every page referenced by a `LinkValue` in `content`, keyed by page id. */
  links: z.record(Id, z.string()),
  publishedAt: Timestamp,
  updatedAt: Timestamp
})
export type PublicPage = z.infer<typeof PublicPage>

/** Settings safe to expose publicly (no deploy webhook). */
export const PublicSettings = SiteSettings.omit({ deployWebhookUrl: true, defaultSeo: true })
export type PublicSettings = z.infer<typeof PublicSettings>

/** Everything the site layout needs, fetched once per build. */
export const PublicSiteData = z.object({
  settings: PublicSettings,
  theme: ThemeTokens,
  navigation: NavigationContent,
  footer: FooterContent,
  /** Paths of pages linked from navigation/footer, keyed by page id. */
  links: z.record(Id, z.string())
})
export type PublicSiteData = z.infer<typeof PublicSiteData>

/** Payload inside a signed preview token. */
export const PreviewTokenPayload = z.object({
  pageId: Id,
  versionId: Id,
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
