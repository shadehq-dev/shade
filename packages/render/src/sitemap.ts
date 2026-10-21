import { LanguageCode, urlProblem, WEB_SCHEMES } from '@shadestack/tree'

/*
 * A sitemap (decision 0017, editor plan "What the web packages own"): the sitemap protocol's XML for a site's pages,
 * with each page's addresses in its other languages (`xhtml:link` with `hreflang`, as search engines read them).
 * Framework-free, so each package serves it its own way (an Astro endpoint, Next's `app/sitemap.xml/route.ts`, a Nuxt
 * server route, a SvelteKit `+server.ts`). Every address is an absolute http(s) URL (others are left out and
 * reported), every value escaped for XML; at most 50,000 pages, the protocol's limit for one file.
 */

export interface SitemapEntry {
  /** The page's address, absolute. */
  url: string
  /** When it last changed: an ISO date or moment. */
  lastModified?: string
  /** The page's address in each language it has, absolute: `{ nl: 'https://…/over', en: 'https://…/en/about' }`. */
  alternates?: Readonly<Record<string, string>>
}

export const MAX_SITEMAP_ENTRIES = 50_000

const XML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&apos;' }
const xml = (text: string) => text.replace(/[&<>"']/g, char => XML_ESCAPES[char]!)

const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2}))?$/

/** The sitemap's XML, and what was left out. */
export function sitemapXml(entries: readonly SitemapEntry[]): { xml: string, issues: string[] } {
  const issues: string[] = []
  const absolute = (url: unknown): string | null => {
    if (typeof url !== 'string') return null
    const trimmed = url.trim()
    return !urlProblem(trimmed, WEB_SCHEMES) && /^https?:\/\/[^/]/i.test(trimmed) ? trimmed : null
  }
  let out = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
  if (entries.length > MAX_SITEMAP_ENTRIES) issues.push(`Only the first ${MAX_SITEMAP_ENTRIES} pages fit in one sitemap`)
  for (const [index, entry] of entries.slice(0, MAX_SITEMAP_ENTRIES).entries()) {
    const url = absolute(entry.url)
    if (!url) {
      issues.push(`Page ${index + 1} has no absolute http(s) address`)
      continue
    }
    out += `  <url>\n    <loc>${xml(url)}</loc>\n`
    if (entry.lastModified !== undefined) {
      if (ISO.test(entry.lastModified)) out += `    <lastmod>${xml(entry.lastModified)}</lastmod>\n`
      else issues.push(`Page ${index + 1}'s last change is not an ISO date`)
    }
    for (const [code, address] of Object.entries(entry.alternates ?? {})) {
      const href = absolute(address)
      if (!LanguageCode.safeParse(code).success || !href) {
        issues.push(`Page ${index + 1}'s address in ${code.slice(0, 20)} is left out`)
        continue
      }
      out += `    <xhtml:link rel="alternate" hreflang="${xml(code)}" href="${xml(href)}"/>\n`
    }
    out += '  </url>\n'
  }
  return { xml: `${out}</urlset>\n`, issues }
}
