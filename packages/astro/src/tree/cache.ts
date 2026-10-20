import { cacheHeaders, type RenderResult } from '@shadestack/render'

/** What `applyCacheHeaders` needs of Astro's global: the page's response. */
export interface AstroResponseContext {
  response: { headers: Headers }
}

/**
 * Sends a page that is the visitor's own (`result.personal`: a server island rendered for them) with
 * `Cache-Control: private, no-store` (`cacheHeaders(result)`), so no shared cache keeps it. Call it in the page's
 * frontmatter, where `resolvePage` runs: `applyCacheHeaders(Astro, result)`. Only the page's own frontmatter is sure
 * to run before Astro sends the headers; a component inside a layout or component that awaits something first
 * (`ShadeTree` in a layout's slot) runs while the page streams, when the headers are already gone.
 */
export function applyCacheHeaders(astro: AstroResponseContext, result: Pick<RenderResult, 'personal'>): void {
  for (const [name, value] of Object.entries(cacheHeaders(result))) astro.response.headers.set(name, value)
}
