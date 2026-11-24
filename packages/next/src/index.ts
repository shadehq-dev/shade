import { deferServerIslands as defer, findPage as findPageAt, serverIslandRoute as islandRoute, shadeFromEnv as fromEnv, type IslandEnv, type PublishedPage, type SiteClient } from '@shadestack/client/render'
import type { RenderResult } from '@shadestack/render'

/**
 * `@shadestack/next`: SHADE for a Next.js site (decision 0017).
 * - `ShadeTree`: a page of the new website editor, resolved by `@shadestack/render`'s `resolvePage` (decision 0017), with
 *   its client islands as client components; `shadeMetadata(headData(…))` for `generateMetadata`, `ShadeJsonLd` for
 *   its structured data, `await shadeNoStore(result)` for a page that is the visitor's own.
 * - `shadeFromEnv()` and `findPage()`: the read client and a page for a catch-all route.
 * - `deferServerIslands(result)` and `serverIslandRoute()`: a static page's server islands, filled per visitor from
 *   the site's own route (`app/shade-island/route.ts`).
 * - The preview route: `shadePreviewProxy` in `proxy.ts`, `readPreview` and `shadePreviewNonce` in `app/preview`;
 *   and `revalidateRoute()` for SHADE's build hook (`app/shade-rebuild/route.ts`).
 * - `ConsentBanner` and `ConsentSettingsLink`: the consent banner (decision 0018 point 6) and the footer's link to it;
 *   import `@shadestack/client/consent.css` once.
 * - Everything of `@shadestack/client`, and of `@shadestack/client/render` the site client (`createSiteClient`),
 *   `slugOfSegments`, `hasMainHeading` and the theme as CSS: with the website plugin, put `themeToCss(site.theme)`
 *   in the root layout; without it the site has no theme from SHADE and styles itself.
 */
export * from '@shadestack/client'
export { createSiteClient, fontFacesCss, hasMainHeading, slugOfSegments, themeToCss } from '@shadestack/client/render'
export type { PublishedLayout, PublishedPage, PublishedTheme, SiteClient, SiteData } from '@shadestack/client/render'
export { ShadeJsonLd, shadeMetadata, shadeNoStore, ShadeTree } from './tree.tsx'
export type { ShadeMetadata } from './tree.tsx'
export type { CodeComponent, CodeComponents } from './nodes.tsx'
export { ShadeClientIsland, ShadeServerIslands, ShadeWidgets } from './island.tsx'
export { ConsentBanner, ConsentSettingsLink } from './consent.tsx'
export { revalidateRoute, shadePreviewNonce, shadePreviewProxy } from './preview.ts'
export { PREVIEW_MESSAGES, readPreview } from '@shadestack/client/preview'
export type { PreviewRead } from '@shadestack/client/preview'
export { cacheHeaders, headData, pageSources, renderServerIsland, resolvePage, sitemapXml } from '@shadestack/render'
export type { HeadData, HeadInput, LibraryComponent, RenderInput, RenderResult, ResolvedNode } from '@shadestack/render'

/** The site client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only.
 * `Collections`: the collection types `shade-types` writes (`shadeFromEnv<ShadeCollections>()`). */
export function shadeFromEnv<Collections extends object = Record<never, never>>(env: Record<string, string | undefined> = process.env): SiteClient<Collections> {
  return fromEnv<Collections>(env)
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
 * renders a deferred server island for the visitor asking (their sign-in cookie, the account API at `SHADE_API_URL` or
 * `SHADE_ACCOUNT_URL`), never cached.
 */
export function serverIslandRoute(env: IslandEnv = process.env): (request: Request) => Promise<Response> {
  return islandRoute(env)
}
