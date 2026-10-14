import { createShadeClient, ShadeApiError, type PublicPage, type ShadeClient } from '@shadecms/client'

/**
 * `@shadecms/next`: SHADE for a Next.js site (decision 0042).
 * - `ShadeBlocks`: a page's blocks, as a server component; a site's own components per block type.
 * - `@shadecms/next/preview`: `ShadePreview`, the draft in SHADE's visual editor (a client component).
 * - `shadeFromEnv()` and `findPage()`: the read client and a page for a catch-all route.
 * - Everything of `@shadecms/client`. Import `@shadecms/client/blocks.css` once, and the theme's CSS
 *   (`themeToCss(site.theme)`) in the root layout.
 */
export * from '@shadecms/client'
export { ShadeBlocks } from './blocks'
export type { ShadeBlockProps, ShadeBlocksProps, ShadeComponents } from './blocks'

/** The read client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only. */
export function shadeFromEnv(env: Record<string, string | undefined> = process.env): ShadeClient {
  const baseUrl = env.SHADE_API_URL
  const token = env.SHADE_API_TOKEN
  if (!baseUrl || !token) throw new Error('Set SHADE_API_URL and SHADE_API_TOKEN (an API token with read scope)')
  return createShadeClient({ baseUrl, token })
}

/**
 * The published page at a catch-all route's segments (`app/[[...slug]]/page.tsx`: `params.slug`), or null when there
 * is none (call `notFound()`). No segments is the home page.
 */
export async function findPage(client: ShadeClient, segments: readonly string[] | undefined, locale?: string): Promise<PublicPage | null> {
  try {
    return await client.page((segments ?? []).map(segment => decodeURIComponent(segment)).join('/'), locale)
  } catch (error) {
    if (error instanceof ShadeApiError && error.status === 404) return null
    throw error
  }
}
