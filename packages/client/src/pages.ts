import { createShadeClient, ShadeApiError, type ShadeClient, type ShadeClientOptions } from '@shadestack/core/sdk'
import type { PublishedPageSummary, PublishedSiteData } from '@shadestack/core/schema'
import type { PublishedLayout, PublishedPage, PublishedTheme } from '@shadestack/render'

/*
 * A site's pages, which a plugin keeps (decision 0013: the website plugin's read models under
 * `/api/v1/content/<plugin>/…`), and what a framework's catch-all route needs, once for every framework package
 * (`@shadestack/next`, `@shadestack/nuxt`, `@shadestack/sveltekit`): the site client from the environment and the page
 * at a path. Core's read client knows no plugin; this one reads the plugin that gives the site's pages, in the shapes
 * `@shadestack/render` resolves.
 */

/** The site data with the website plugin's theme (absent without the plugin: the frontend styles itself). */
export type SiteData = PublishedSiteData & PublishedTheme

/** The reads of the plugin that keeps the site's pages. */
export interface SiteReads {
  /** Settings, navigation, footer and the theme, in a language (the default when `locale` is missing). */
  site(locale?: string): Promise<SiteData>
  /** Every published page in every visible language (for getStaticPaths and the sitemap). */
  pages(): Promise<PublishedPageSummary[]>
  /** Every redirect of the site (the build makes a redirect page for each). */
  redirects(): Promise<{ from: string, to: string, status: 301 | 302 }[]>
  /** One published page by its slug in a language (`""` = home). Throws ShadeApiError 404 when missing. */
  page(slug: string, locale?: string): Promise<PublishedPage>
  /** The default header and footer in a language, for the frontend's own pages (an account page, the not-found page). */
  layout(locale?: string): Promise<PublishedLayout>
  /** Draft page for a signed preview token. Throws 401 when the token is invalid or expired. */
  preview(token: string): Promise<PublishedPage>
  /**
   * The same draft with its stored node tree, for the website editor's canvas (decision 0021): the site's edit route
   * renders `tree` with `@shadestack/render`. Throws 401 when the token is invalid or expired.
   */
  canvas(token: string): Promise<PublishedPage>
}

/** Core's read client with the site's pages; `Collections`: the collection types `shade-types` writes (KA17). */
export type SiteClient<Collections extends object = Record<never, never>> = Omit<ShadeClient<Collections>, 'site'> & SiteReads

export interface SiteClientOptions extends ShadeClientOptions {
  /** The plugin whose read models give the site's pages: the official website plugin unless they come from another. */
  pagesPlugin?: string
}

/** The plugin that gives a site its pages when the client is not told another (`pagesPlugin`). */
const DEFAULT_PAGES_PLUGIN = 'website'

/**
 * The site's read client: core's (`createShadeClient`) and the reads of the plugin that keeps its pages.
 * `Collections`: the types `shade-types` writes, so `collection(slug)` knows each collection's data.
 */
export function createSiteClient<Collections extends object = Record<never, never>>(options: SiteClientOptions): SiteClient<Collections> {
  const { pagesPlugin, ...rest } = options
  const client = createShadeClient<Collections>(rest)
  const at = `/${encodeURIComponent(pagesPlugin ?? DEFAULT_PAGES_PLUGIN)}` as const
  return {
    ...client,
    // The site data is core's; the plugin's parts of it (the theme) come with it as the plugin gave them.
    site: locale => client.site(locale) as Promise<SiteData>,
    pages: () => client.read(`${at}/pages`),
    redirects: () => client.read(`${at}/redirects`),
    page: (slug, locale) => client.read(`${at}/pages/by-slug`, { slug, ...(locale ? { locale } : {}) }),
    layout: locale => client.read(`${at}/layout`, locale ? { locale } : {}),
    preview: token => client.read(`${at}/preview`, { token }),
    canvas: token => client.read(`${at}/canvas`, { token })
  }
}

/** The site client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only; `Collections` as `createSiteClient`'s. */
export function shadeFromEnv<Collections extends object = Record<never, never>>(env: Record<string, string | undefined>): SiteClient<Collections> {
  const baseUrl = env.SHADE_API_URL
  const token = env.SHADE_API_TOKEN
  if (!baseUrl || !token) throw new Error('Set SHADE_API_URL and SHADE_API_TOKEN (an API token with read scope)')
  return createSiteClient<Collections>({ baseUrl, token })
}

/**
 * The slug at a route's segments, as frameworks hand them over: some still percent-encoded (Next.js), some decoded
 * already (Nuxt, SvelteKit). Decoding again is safe for every slug SHADE allows (no `%` in one); a segment that is
 * not valid percent-encoding is no page: null.
 */
export function slugOfSegments(segments: readonly string[]): string | null {
  const parts: string[] = []
  for (const segment of segments) {
    if (!segment) continue
    try {
      parts.push(decodeURIComponent(segment))
    } catch {
      return null
    }
  }
  return parts.join('/')
}

/**
 * The published page at a catch-all route's segments, or null when there is none (answer 404). No segments is the
 * home page; a malformed segment is no page, never an error.
 */
export async function findPage(client: Pick<SiteReads, 'page'>, segments: readonly string[], locale?: string): Promise<PublishedPage | null> {
  const slug = slugOfSegments(segments)
  if (slug === null) return null
  try {
    return await client.page(slug, locale)
  } catch (error) {
    if (error instanceof ShadeApiError && error.status === 404) return null
    throw error
  }
}
