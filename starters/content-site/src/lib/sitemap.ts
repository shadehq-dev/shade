import type { SitemapEntry } from '@shadestack/render'

/**
 * The sitemap's addresses: each language's list, and each article in every language it is published in, with its
 * addresses in the others (`hreflang`). An article's slug may be translated, so its versions are matched by id.
 * `articles` are each language's published articles; `absolute` makes a path the site's full address.
 */
export function sitemapEntries(
  articles: readonly (readonly [string, readonly { id: string, updatedAt: string, data: { slug: string } }[]])[],
  path: { list: (locale: string) => string, article: (locale: string, slug: string) => string },
  absolute: (path: string) => string
): SitemapEntry[] {
  const lists = Object.fromEntries(articles.map(([code]) => [code, absolute(path.list(code))]))
  const byId = new Map<string, { updatedAt: string, urls: Record<string, string> }>()
  for (const [code, entries] of articles) {
    for (const entry of entries) {
      const known = byId.get(entry.id) ?? { updatedAt: entry.updatedAt, urls: {} }
      known.urls[code] = absolute(path.article(code, entry.data.slug))
      if (entry.updatedAt > known.updatedAt) known.updatedAt = entry.updatedAt
      byId.set(entry.id, known)
    }
  }
  return [
    ...Object.values(lists).map(url => ({ url, alternates: lists })),
    ...[...byId.values()].flatMap(({ updatedAt, urls }) => Object.values(urls).map(url => ({ url, lastModified: updatedAt, alternates: urls })))
  ]
}
