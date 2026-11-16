import type { APIRoute } from 'astro'
import { sitemapXml } from '@shadestack/astro/tree'
import { allArticles, articlePath, languages, siteIn } from '../lib/content.ts'
import { sitemapEntries } from '../lib/sitemap.ts'

/**
 * The sitemap: each language's list, and every published article in each language it has, with its addresses in the
 * others (`hreflang`). One file holds up to 50,000 addresses.
 */
export const GET: APIRoute = async ({ site: configured }) => {
  const [{ all }, site] = await Promise.all([languages(), siteIn()])
  const base = configured ?? new URL(site.settings.siteUrl)
  const articles = await Promise.all(all.map(async code => [code, await allArticles(code)] as const))
  const { xml } = sitemapXml(sitemapEntries(articles, { list: code => `/${code}/`, article: articlePath }, path => new URL(path, base).href))
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } })
}
