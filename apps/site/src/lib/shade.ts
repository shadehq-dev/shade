import '../plugins'
import { SHADE_API_TOKEN, SHADE_API_URL } from 'astro:env/server'
import type { RenderContext } from '@shadecms/shade/blocks'
import type { PublicPage, PublicSiteData } from '@shadecms/shade/schema'
import { createShadeClient } from '@shadecms/shade/sdk'

export const shade = createShadeClient({ baseUrl: SHADE_API_URL, token: SHADE_API_TOKEN })

let sitePromise: Promise<PublicSiteData> | undefined

/** Site data (settings, theme, navigation, footer), fetched once per build. */
export function getSiteData(): Promise<PublicSiteData> {
  sitePromise ??= shade.site()
  return sitePromise
}

/** URL path of a page slug: `""` → `/`, `about` → `/about`. */
export function pathForSlug(slug: string): string {
  return slug ? `/${slug}` : '/'
}

/** Render context for BlockRenderer: page media, page + global links. */
export function renderContext(page: PublicPage, site: PublicSiteData, preview = false): RenderContext {
  return {
    media: page.media,
    links: { ...site.links, ...page.links },
    preview
  }
}
