import type { APIRoute } from 'astro'
import { getSiteData } from '../lib/shade'
import { sitemapIndex } from '../lib/sitemap'

/** sitemap.xml: the index of one sitemap per visible language (decision 0015, `sitemap-[lang].xml.ts`). Prerendered. */
export const GET: APIRoute = async () => {
  const site = await getSiteData()
  const languages = [site.settings.languages.default, ...site.settings.languages.others.map(other => other.code)]
  return new Response(sitemapIndex(site.settings.siteUrl, languages), { headers: { 'content-type': 'application/xml; charset=utf-8' } })
}
