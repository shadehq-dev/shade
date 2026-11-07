import * as z from 'zod'
import { PublishedConsentCategory } from '../../consent/shared/consent'
import { Id } from '../../../kernel/common'
import { ContentSources } from '../../../kernel/content-sources'
import { FooterContent, NavigationContent } from './layout'
import { PublishedMedia } from '../../media/shared'
import { PublishedSettings } from '../../settings/shared'
import { PublishedPageSummary } from '../../paths/shared'
import { PreviewLink, PreviewTokenPayload } from '../../preview/shared'

/*
 * Shapes of core's own content API (`/api/v1/content/*`), consumed by `@shadestack/core/sdk`, the framework packages
 * and the Astro site. Everything is resolved server-side: absolute URLs, page links as paths, media inlined. A page,
 * the layout and the theme are the website plugin's read models (decision 0013), which it gives under its own prefix
 * and in the site data (`read.site`); their shapes are `@shadestack/render`'s (`PublishedPage`, `PublishedLayout`,
 * `PublishedTheme`), beside the renderer that reads them, so core types none of them.
 */

// Media as the public API serves it is media's own shape.
export { PublishedMedia }

export { PreviewLink, PreviewTokenPayload, PublishedPageSummary, PublishedSettings }

/**
 * Everything the site layout needs, fetched once per build. `navigation`, `footer` and `links` are given by
 * the plugin that keeps them (the website plugin, `read.site`); without it they are the defaults. Other keys plugins
 * give (the website plugin's `theme` and `fontFaces`, `@shadestack/render`'s `PublishedTheme`) pass as they gave them.
 */
export const PublishedSiteData = z.object({
  /** The language navigation and footer are in. */
  locale: z.string(),
  /** Settings; `languages.others` lists only the visible languages. */
  settings: PublishedSettings,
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
