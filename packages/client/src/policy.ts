/*
 * The directives of the Content-Security-Policy SHADE gives a site's pages (decision 0017 point 6), plain, with no
 * imports: the preview helpers use it on any runtime, `content-security.ts` (Node's hashes) gives it to Astro.
 */

/** What the page's `<head>` holds (empty without one): only the layout writes there. */
export const headOf = (html: string) => /<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>/i.exec(html)?.[1] ?? ''

export interface PolicyOptions {
  /** Where the browser calls SHADE (forms, analytics, accounts, shop): SHADE_ACCOUNT_URL or SHADE_API_URL. */
  accountApiUrl: string
  /** Where SHADE serves media: images of live data blocks (decision 0017) come from there. */
  mediaBaseUrl?: string | undefined
  /** The page's own inline scripts: hashes, or its framework's nonce. */
  scripts: readonly string[]
  /** The page's own inline styles: hashes, or its framework's nonce. */
  styles: readonly string[]
}

/** A policy's directives, each its name and its sources. */
export type PolicyDirective = [string, ...string[]]

/**
 * The directives of a site's page.
 * - Scripts: the site's own files and the page's own inline scripts. `wasm-unsafe-eval` lets the Search block's
 *   Pagefind run its WebAssembly; it does not allow `eval`.
 * - Styles: the site's own files and the page's own inline styles: CSS put in some other way doesn't apply.
 * - Calls: the site and SHADE's account API. Images, fonts and everything else: the site only (and SHADE's media).
 */
export function policyDirectives(options: PolicyOptions): PolicyDirective[] {
  const api = new URL(options.accountApiUrl).origin
  const media = options.mediaBaseUrl ? [new URL(options.mediaBaseUrl).origin] : []
  return [
    ['default-src', '\'self\''],
    ['script-src', '\'self\'', '\'wasm-unsafe-eval\'', ...options.scripts],
    ['style-src', '\'self\'', ...options.styles],
    ['img-src', '\'self\'', 'data:', ...media],
    // Web fonts: copied into a static build; a page rendered per request loads them from SHADE's media.
    ['font-src', '\'self\'', 'data:', ...media],
    ['connect-src', '\'self\'', api],
    ['form-action', '\'self\'', api],
    ['base-uri', '\'self\''],
    ['object-src', '\'none\'']
  ]
}

/** The directives as the header's (or the meta tag's) text, each source once. */
export function policyText(directives: readonly PolicyDirective[]): string {
  return directives.map(([name, ...sources]) => [name, ...new Set(sources)].join(' ')).join('; ')
}
