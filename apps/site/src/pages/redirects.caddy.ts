import type { APIRoute } from 'astro'
import { caddyRedirects } from '../lib/redirects'
import { shade } from '../lib/shade'

/**
 * `/redirects.caddy`: the site's redirects as Caddy rules, written into the static build. Both Caddyfiles import it,
 * so old addresses answer with a real 301/302 (the meta-refresh pages of `[...slug].astro` stay as a fallback). Caddy
 * does not serve the file itself.
 */
export const prerender = true

export const GET: APIRoute = async () => {
  const [pages, redirects] = await Promise.all([shade.pages(), shade.redirects()])
  return new Response(caddyRedirects(redirects, new Set(pages.map(page => page.path))), {
    headers: { 'content-type': 'text/plain; charset=utf-8' }
  })
}
