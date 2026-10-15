import { createShadeClient, ShadeApiError, type PublicPage, type ShadeClient } from '@shadecms/client'

/**
 * `@shadecms/nuxt`: SHADE for a Nuxt site (decision 0042).
 * - `@shadecms/nuxt/module`: registers `<ShadeBlocks>` and `<ShadePreview>` and the blocks' stylesheet.
 * - `ShadeBlocks`, `ShadePreview`: also importable directly (plain Vue).
 * - `shadeFromEnv()` and `findPage()` for a catch-all page (`pages/[...slug].vue`), on the server.
 * - Everything of `@shadecms/client`. Put the theme's CSS (`themeToCss(site.theme)`) in the app's head.
 */
export * from '@shadecms/client'
export { ShadeBlocks, ShadePreview } from './components'
export type { ShadeComponents } from './components'

/** The read client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only. */
export function shadeFromEnv(env: Record<string, string | undefined> = process.env): ShadeClient {
  const baseUrl = env.SHADE_API_URL
  const token = env.SHADE_API_TOKEN
  if (!baseUrl || !token) throw new Error('Set SHADE_API_URL and SHADE_API_TOKEN (an API token with read scope)')
  return createShadeClient({ baseUrl, token })
}

/**
 * The published page at a catch-all page's segments (`route.params.slug`), or null when there is none (throw a 404
 * with `createError`). No segments is the home page.
 */
export async function findPage(client: ShadeClient, segments: readonly string[] | string | undefined, locale?: string): Promise<PublicPage | null> {
  const parts = Array.isArray(segments) ? segments : segments ? [segments] : []
  try {
    return await client.page(parts.map(segment => decodeURIComponent(segment)).join('/'), locale)
  } catch (error) {
    if (error instanceof ShadeApiError && error.status === 404) return null
    throw error
  }
}
