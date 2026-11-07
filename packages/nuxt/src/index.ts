import { findPage as findPageAt, shadeFromEnv as fromEnv, type PublishedPage, type ShadeClient } from '@shadestack/client'
import { deferServerIslands as defer, type IslandEnv } from '@shadestack/client/render'
import type { RenderResult } from '@shadestack/render'

/**
 * `@shadestack/nuxt`: SHADE for a Nuxt site (decision 0017).
 * - `@shadestack/nuxt/module`: registers `<ShadeTree>` and the rendering core's stylesheet.
 * - `ShadeTree`: a page of the new website editor, resolved by `@shadestack/render`'s `resolvePage` (decision 0017), with
 *   its client islands hydrated by Vue; `useHead(shadeHead(headData(…)))` for its head.
 * - `shadeFromEnv()` and `findPage()` for a catch-all page (`pages/[...slug].vue`), on the server.
 * - `deferServerIslands(result)` in the server route of a static page: its server islands filled per visitor from the
 *   island route the module adds.
 * - Everything of `@shadestack/client`. Put the theme's CSS (`themeToCss(site.theme)`) in the app's head.
 */
export * from '@shadestack/client'
export { ShadeClientIsland, shadeHead, ShadeTree } from './tree'
export type { CodeComponents, ShadeHeadInput } from './tree'
export { cacheHeaders, headData, pageSources, renderServerIsland, resolvePage, sitemapXml } from '@shadestack/render'
export type { HeadData, HeadInput, LibraryComponent, RenderInput, RenderResult, ResolvedNode } from '@shadestack/render'

/** The read client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only. */
export function shadeFromEnv(env: Record<string, string | undefined> = process.env): ShadeClient {
  return fromEnv(env)
}

/**
 * The published page at a catch-all page's segments (`route.params.slug`), or null when there is none or a segment
 * is malformed (throw a 404 with `createError`). No segments is the home page.
 */
export function findPage(client: ShadeClient, segments: readonly string[] | string | undefined, locale?: string): Promise<PublishedPage | null> {
  return findPageAt(client, Array.isArray(segments) ? segments : segments ? [segments as string] : [], locale)
}

/**
 * A static page's server islands (resolved with `serverIslands: 'defer'`) sealed into their placeholders with
 * `SHADE_ISLAND_SECRET`, in the server route that makes the page's data: `ShadeTree` renders the placeholders and fills
 * each for the visitor from the island route the module adds (`GET /shade-island`). Throws without the secret.
 */
export function deferServerIslands(result: RenderResult, env: IslandEnv = process.env): Promise<RenderResult> {
  return defer(result, env)
}
