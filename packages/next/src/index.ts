import { findPage as findPageAt, shadeFromEnv as fromEnv, type PublishedPage, type SiteClient } from '@shadestack/client/render'
import { deferServerIslands as defer, serverIslandRoute as islandRoute, type IslandEnv } from '@shadestack/client/render'
import type { RenderResult } from '@shadestack/render'

/**
 * `@shadestack/next`: SHADE for a Next.js site (decision 0017).
 * - `ShadeTree`: a page of the new website editor, resolved by `@shadestack/render`'s `resolvePage` (decision 0017), with
 *   its client islands as client components; `shadeMetadata(headData(…))` for `generateMetadata`, `ShadeJsonLd` for
 *   its structured data, `await shadeNoStore(result)` for a page that is the visitor's own.
 * - `shadeFromEnv()` and `findPage()`: the read client and a page for a catch-all route.
 * - `deferServerIslands(result)` and `serverIslandRoute()`: a static page's server islands, filled per visitor from
 *   the site's own route (`app/shade-island/route.ts`).
 * - Everything of `@shadestack/client`, and of `@shadestack/client/render` the site client (`createSiteClient`),
 *   `slugOfSegments`, `hasMainHeading` and the theme as CSS: with the website plugin, put `themeToCss(site.theme)`
 *   in the root layout; without it the site has no theme from SHADE and styles itself.
 */
export * from '@shadestack/client'
export { createSiteClient, fontFacesCss, hasMainHeading, slugOfSegments, themeToCss } from '@shadestack/client/render'
export type { PublishedLayout, PublishedPage, PublishedTheme, SiteClient, SiteData } from '@shadestack/client/render'
export { ShadeJsonLd, shadeMetadata, shadeNoStore, ShadeTree } from './tree'
export type { ShadeMetadata } from './tree'
export type { CodeComponent, CodeComponents } from './nodes'
export { ShadeClientIsland, ShadeServerIslands, ShadeWidgets } from './island'
export { cacheHeaders, headData, pageSources, renderServerIsland, resolvePage, sitemapXml } from '@shadestack/render'
export type { HeadData, HeadInput, LibraryComponent, RenderInput, RenderResult, ResolvedNode } from '@shadestack/render'

/** The site client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only. */
export function shadeFromEnv(env: Record<string, string | undefined> = process.env): SiteClient {
  return fromEnv(env)
}

/**
 * The published page at a catch-all route's segments (`app/[[...slug]]/page.tsx`: `params.slug`), or null when there
 * is none or a segment is malformed (call `notFound()`). No segments is the home page.
 */
export function findPage(client: SiteClient, segments: readonly string[] | undefined, locale?: string): Promise<PublishedPage | null> {
  return findPageAt(client, segments ?? [], locale)
}

/**
 * A static page's server islands (resolved with `serverIslands: 'defer'`) sealed into their placeholders with
 * `SHADE_ISLAND_SECRET`, to render with `ShadeTree`: in the browser each is filled for the visitor from the site's
 * island route (`serverIslandRoute`). Throws without the secret.
 */
export function deferServerIslands(result: RenderResult, env: IslandEnv = process.env): Promise<RenderResult> {
  return defer(result, env)
}

/**
 * The island route, a route handler: `export const GET = serverIslandRoute()` in `app/shade-island/route.ts`. It
 * renders a deferred server island for the visitor asking (their sign-in cookie, the user API at `SHADE_API_URL` or
 * `SHADE_USER_URL`), never cached.
 */
export function serverIslandRoute(env: IslandEnv = process.env): (request: Request) => Promise<Response> {
  return islandRoute(env)
}
