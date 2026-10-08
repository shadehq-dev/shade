import type { APIRoute } from 'astro'
import { getSiteData } from '../lib/shade'

/** robots.txt: allow everything except the preview route. Prerendered. */
export const GET: APIRoute = async () => {
  const site = await getSiteData()
  const body = ['User-agent: *', 'Disallow: /preview', '', `Sitemap: ${site.settings.siteUrl}/sitemap.xml`, ''].join('\n')
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
}
