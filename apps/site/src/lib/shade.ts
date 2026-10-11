import '../plugins'
import { SHADE_API_TOKEN, SHADE_API_URL } from 'astro:env/server'
import type { RenderContext } from '@shadecms/shade/blocks'
import type { PublicPage, PublicSiteData } from '@shadecms/shade/schema'
import { createShadeClient, ShadeApiError } from '@shadecms/shade/sdk'

export const shade = createShadeClient({ baseUrl: SHADE_API_URL, token: SHADE_API_TOKEN })

const sites = new Map<string, Promise<PublicSiteData>>()

/**
 * Site data (settings, theme, navigation, footer) in a language, fetched once per build and language. A language
 * the site does not show (a hidden one in preview) gets the default language's.
 */
export function getSiteData(locale?: string): Promise<PublicSiteData> {
  const key = locale ?? ''
  if (!sites.has(key)) {
    sites.set(key, shade.site(locale).catch((error: unknown) => {
      if (locale && error instanceof ShadeApiError && error.status === 404) return getSiteData()
      throw error
    }))
  }
  return sites.get(key)!
}

/** Render context for BlockRenderer: page media, page + global links. */
export function renderContext(page: PublicPage, site: PublicSiteData, preview = false): RenderContext {
  return {
    media: page.media,
    links: { ...site.links, ...page.links },
    preview
  }
}
