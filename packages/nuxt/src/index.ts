import { findPage as findPageAt, shadeFromEnv as fromEnv, type PublicPage, type ShadeClient } from '@shadecms/client'

/**
 * `@shadecms/nuxt`: SHADE for a Nuxt site (decision 0042).
 * - `@shadecms/nuxt/module`: registers `<ShadeBlocks>` and `<ShadePreview>` and the blocks' stylesheet.
 * - `ShadeBlocks`, `ShadePreview`: also importable directly (plain Vue).
 * - `ShadeTree`: a page of the new website editor, resolved by `@shadecms/render`'s `resolvePage` (decision 0063), with
 *   its client islands hydrated by Vue; `useHead(shadeHead(headData(…)))` for its head.
 * - `shadeFromEnv()` and `findPage()` for a catch-all page (`pages/[...slug].vue`), on the server.
 * - Everything of `@shadecms/client`. Put the theme's CSS (`themeToCss(site.theme)`) in the app's head.
 */
export * from '@shadecms/client'
export { ShadeBlocks, ShadePreview } from './components'
export type { ShadeComponents } from './components'
export { ShadeClientIsland, shadeHead, ShadeTree } from './tree'
export type { ShadeHeadInput } from './tree'
export { cacheHeaders, headData, pageSources, renderServerIsland, resolvePage, sitemapXml } from '@shadecms/render'
export type { HeadData, HeadInput, LibraryComponent, RenderInput, RenderResult, ResolvedNode } from '@shadecms/render'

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
