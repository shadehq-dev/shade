/*
 * Sitemaps per language (decision 0015): `/sitemap.xml` is an index of one sitemap per visible language
 * (`/sitemap-<code>.xml`). Each lists that language's indexable pages, with `hreflang` alternates to the same page
 * in the other languages and `x-default` (the default language), so search engines know which pages translate each
 * other.
 */

export interface SitemapPage {
  id: string
  locale: string
  path: string
  updatedAt: string
}

const escapeXml = (value: string) => value.replace(/[<>&'"]/g, char => `&#${char.charCodeAt(0)};`)
const absolute = (siteUrl: string, path: string) => siteUrl + (path === '/' ? '' : path)

/** The sitemap index: one entry per language. */
export function sitemapIndex(siteUrl: string, languages: readonly string[]): string {
  const entries = languages.map(code => `  <sitemap><loc>${escapeXml(`${siteUrl}/sitemap-${code}.xml`)}</loc></sitemap>`)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</sitemapindex>\n`
}

/** One language's sitemap. `pages` are every language's indexable pages; this one's are listed. */
export function languageSitemap(siteUrl: string, locale: string, defaultLocale: string, pages: readonly SitemapPage[]): string {
  const byId = new Map<string, SitemapPage[]>()
  for (const page of pages) byId.set(page.id, [...(byId.get(page.id) ?? []), page])
  const urls = pages.filter(page => page.locale === locale).map((page) => {
    const versions = byId.get(page.id) ?? [page]
    const links = versions.length > 1
      ? [
          ...versions.map(version => `    <xhtml:link rel="alternate" hreflang="${escapeXml(version.locale)}" href="${escapeXml(absolute(siteUrl, version.path))}"/>`),
          ...versions.filter(version => version.locale === defaultLocale).map(version => `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(absolute(siteUrl, version.path))}"/>`)
        ]
      : []
    return [`  <url>`, `    <loc>${escapeXml(absolute(siteUrl, page.path))}</loc>`, `    <lastmod>${escapeXml(page.updatedAt)}</lastmod>`, ...links, `  </url>`].join('\n')
  })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`
}
