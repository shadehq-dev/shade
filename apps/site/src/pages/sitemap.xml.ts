import type { APIRoute } from 'astro'
import { getSiteData, shade } from '../lib/shade'

/** sitemap.xml of all published, indexable pages in every visible language. Prerendered. */
export const GET: APIRoute = async () => {
  const [pages, site] = await Promise.all([shade.pages(), getSiteData()])
  const urls = pages
    .filter(page => !page.noindex && page.slug !== '404')
    .map(page => `  <url><loc>${escapeXml(site.settings.siteUrl + (page.path === '/' ? '' : page.path))}</loc><lastmod>${page.updatedAt}</lastmod></url>`)

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } })
}

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, char => `&#${char.charCodeAt(0)};`)
}
