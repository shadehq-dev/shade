import { deferServerIslands as defer, findPage as findPageAt, shadeFromEnv as fromEnv, type IslandEnv, type PublishedPage, type SiteClient } from '@shadestack/client/render'
import { cacheHeaders, type RenderResult } from '@shadestack/render'

/**
 * `@shadestack/nuxt`: SHADE for a Nuxt site (decision 0017).
 * - `@shadestack/nuxt/module`: registers `<ShadeTree>`, `<ShadeConsentBanner>` and `<ShadeConsentSettingsLink>` (the
 *   consent banner, decision 0018 point 6), the rendering core's and the banner's stylesheets.
 * - `ShadeTree`: a page of the new website editor, resolved by `@shadestack/render`'s `resolvePage` (decision 0017), with
 *   its client islands hydrated by Vue; `useHead(shadeHead(headData(…)))` for its head.
 * - `shadeFromEnv()` and `findPage()` for a catch-all page (`pages/[...slug].vue`), on the server; `shadeNoStore(event,
 *   result)` in the server route for a page that is the visitor's own.
 * - `deferServerIslands(result)` in the server route of a static page: its server islands filled per visitor from the
 *   island route the module adds.
 * - The preview route: `readPreview` and `shadePreviewHeaders(event)` in the server route that reads the draft; the
 *   module gives the page its policy and adds the rebuild route for SHADE's build hook (`POST /shade-rebuild`).
 * - Everything of `@shadestack/client`, and of `@shadestack/client/render` the site client (`createSiteClient`),
 *   `slugOfSegments`, `hasMainHeading` and the theme as CSS: with the website plugin, put `themeToCss(site.theme)`
 *   in the app's head; without it the site has no theme from SHADE and styles itself.
 */
export * from '@shadestack/client'
export { createSiteClient, fontFacesCss, hasMainHeading, slugOfSegments, themeToCss } from '@shadestack/client/render'
export type { PublishedLayout, PublishedPage, PublishedTheme, SiteClient, SiteData } from '@shadestack/client/render'
export { ShadeClientIsland, shadeHead, ShadeTree } from './tree.ts'
export { ConsentBanner, ConsentSettingsLink } from './consent.ts'
export { shadePreviewHeaders } from './preview.ts'
export type { PreviewResponseEvent } from './preview.ts'
export { PREVIEW_MESSAGES, readPreview } from '@shadestack/client/preview'
export type { PreviewRead } from '@shadestack/client/preview'
export type { CodeComponents, ShadeHeadInput } from './tree.ts'
export { cacheHeaders, headData, pageSources, renderServerIsland, resolvePage, sitemapXml } from '@shadestack/render'
export type { HeadData, HeadInput, LibraryComponent, RenderInput, RenderResult, ResolvedNode } from '@shadestack/render'

/** The site client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only.
 * `Collections`: the collection types `shade-types` writes (`shadeFromEnv<ShadeCollections>()`). */
export function shadeFromEnv<Collections extends object = Record<never, never>>(env: Record<string, string | undefined> = process.env): SiteClient<Collections> {
  return fromEnv<Collections>(env)
}

/** What `shadeNoStore` uses of h3's event: the response it sets the header on. */
export interface ShadeResponseEvent {
  node: { res: { setHeader: (name: string, value: string) => unknown } }
}

/**
 * Keeps the server route's answer for a page that is the visitor's own (`result.personal`: a server island rendered
 * for them) out of every shared cache: `result: shadeNoStore(event, result)` sends the JSON with
 * `Cache-Control: private, no-store` (`cacheHeaders(result)`), as `ShadeTree` does for the HTML Nuxt renders on the
 * server. Gives the result back.
 */
export function shadeNoStore<Result extends Pick<RenderResult, 'personal'>>(event: ShadeResponseEvent, result: Result): Result {
  for (const [name, value] of Object.entries(cacheHeaders(result))) event.node.res.setHeader(name, value)
  return result
}

/**
 * The published page at a catch-all page's segments (`route.params.slug`), or null when there is none or a segment
 * is malformed (throw a 404 with `createError`). No segments is the home page.
 */
export function findPage(client: SiteClient, segments: readonly string[] | string | undefined, locale?: string): Promise<PublishedPage | null> {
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
