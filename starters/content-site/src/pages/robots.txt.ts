import type { APIRoute } from 'astro'
import { siteIn } from '../lib/content.ts'

/** robots.txt: everything may be indexed but the rebuild and preview routes; the sitemap's address. */
export const GET: APIRoute = async ({ site: configured }) => {
  const base = configured ?? new URL((await siteIn()).settings.siteUrl)
  const body = ['User-agent: *', 'Disallow: /shade-rebuild', 'Disallow: /preview', '', `Sitemap: ${new URL('/sitemap.xml', base).href}`, ''].join('\n')
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
}
