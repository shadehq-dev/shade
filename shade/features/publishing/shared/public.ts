import * as z from 'zod'
import { PublishedConsentCategory } from '../../consent/shared/index.ts'
import { ContentSources } from '../../../kernel/content-sources.ts'
import { PublishedMedia } from '../../media/shared/index.ts'
import { PublishedSettings } from '../../settings/shared/index.ts'
import { PublishedPageSummary } from '../../paths/shared/index.ts'
import { PreviewLink, PreviewTokenPayload } from '../../preview/shared/index.ts'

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
 * Everything the site layout needs, fetched once per build: core's own keys. The keys plugins give (`read.site`: the
 * website plugin's `navigation`, `footer`, `links`, `theme` and `fontFaces`, typed by the plugin and
 * `@shadestack/render`) pass as they gave them; core keeps no site structure (decision 0013).
 */
export const PublishedSiteData = z.object({
  /** The language the site data is in. */
  locale: z.string(),
  /** Settings; `languages.others` lists only the visible languages. */
  settings: PublishedSettings,
  /** The installed plugins that are on: the layout renders their site parts' `head` (decision 0009). */
  plugins: z.array(z.string()).default([]),
  /** What switched-on plugins need consent for (decision 0018); the layout shows the banner only when not empty. */
  consent: z.array(PublishedConsentCategory).default([]),
  /** The banner configuration those categories make (logged by SHADE, decision 0018 point 6); a receipt names it. */
  consentConfiguration: z.string().nullable().default(null),
  /** Outside hosts switched-on plugins' site parts load from, for the page's Content-Security-Policy. */
  contentSources: ContentSources.default({}),
  /** Whether visitors can have accounts (decision 0006): without them a server island's visitor is never signed in. */
  visitorAccounts: z.boolean().default(false)
})
export type PublishedSiteData = z.infer<typeof PublishedSiteData>
