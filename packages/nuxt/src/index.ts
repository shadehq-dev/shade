import { findPage as findPageAt, shadeFromEnv as fromEnv, type PublicPage, type ShadeClient } from '@shadecms/client'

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
  return fromEnv(env)
}

/**
 * The published page at a catch-all page's segments (`route.params.slug`), or null when there is none or a segment
 * is malformed (throw a 404 with `createError`). No segments is the home page.
 */
export function findPage(client: ShadeClient, segments: readonly string[] | string | undefined, locale?: string): Promise<PublicPage | null> {
  return findPageAt(client, Array.isArray(segments) ? segments : segments ? [segments as string] : [], locale)
}
