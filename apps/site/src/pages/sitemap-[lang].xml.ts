import type { APIRoute, GetStaticPaths } from 'astro'
import { getSiteData, notFoundPages, shade } from '../lib/shade'
import { languageSitemap } from '../lib/sitemap'

/**
 * One language's sitemap (decision 0015): its published, indexable pages, with `hreflang` alternates to the same
 * pages in the other languages. The not-found page is never in it. Prerendered.
 */
export const getStaticPaths = (async () => {
  const site = await getSiteData()
  return [site.settings.languages.default, ...site.settings.languages.others.map(other => other.code)].map(lang => ({ params: { lang } }))
}) satisfies GetStaticPaths

export const GET: APIRoute = async ({ params }) => {
  const [pages, site, notFound] = await Promise.all([shade.pages(), getSiteData(), notFoundPages()])
  const indexable = pages.filter(page => !page.noindex && !notFound.some(entry => entry.id === page.id))
  const xml = languageSitemap(site.settings.siteUrl, params.lang!, site.settings.languages.default, indexable)
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } })
}
