import { deferServerIslands as defer, findPage as findPageAt, serverIslandRoute as islandRoute, shadeFromEnv as fromEnv, type IslandEnv, type PublishedPage, type SiteClient } from '@shadestack/client/render'
import { cacheHeaders, type RenderResult } from '@shadestack/render'
import { keep } from './no-store.ts'

/**
 * `@shadestack/sveltekit`: SHADE for a SvelteKit site (decision 0017).
 * - `ShadeTree`: a page of the new website editor, resolved by `@shadestack/render`'s `resolvePage` (decision 0017), with
 *   its client islands hydrated by Svelte; `ShadeHead` writes its `headData` in `<svelte:head>`;
 *   `shadeNoStore(result, setHeaders)` in the `load` function for a page that is the visitor's own.
 * - `shadeFromEnv(env)` (pass `$env/dynamic/private`) and `findPage()` for a catch-all route (`[...slug]`).
 * - `deferServerIslands(result, env)` in a prerendered page's `load` and `serverIslandRoute(env)` in
 *   `src/routes/shade-island/+server.ts`: the page's server islands filled per visitor from the site's own route.
 * - The preview route: `readPreview` in its `load`, and `shadePreviewHandle(env)` (`@shadestack/sveltekit/preview`, on
 *   the server only) in `src/hooks.server.ts` for its headers and policy. SvelteKit has no revalidation of its own: SHADE's build hook rebuilds a prerendered site (the host's
 *   deploy hook).
 * - `ConsentBanner` and `ConsentSettingsLink`: the consent banner (decision 0018 point 6) and the footer's link to it;
 *   import `@shadestack/client/consent.css` once.
 * - Everything of `@shadestack/client`, and of `@shadestack/client/render` the site client (`createSiteClient`),
 *   `slugOfSegments`, `hasMainHeading` and the theme as CSS: with the website plugin, put `themeToCss(site.theme)`
 *   in the root layout; without it the site has no theme from SHADE and styles itself.
 */
export * from '@shadestack/client'
export { createSiteClient, fontFacesCss, hasMainHeading, slugOfSegments, themeToCss } from '@shadestack/client/render'
export type { PublishedLayout, PublishedPage, PublishedTheme, SiteClient, SiteData } from '@shadestack/client/render'
export { default as ShadeTree } from './ShadeTree.svelte'
export { default as ShadeNode } from './ShadeNode.svelte'
export { default as ShadeHead } from './ShadeHead.svelte'
export { default as ShadeClientIsland } from './ShadeClientIsland.svelte'
export { default as ConsentBanner } from './ConsentBanner.svelte'
export { default as ConsentSettingsLink } from './ConsentSettingsLink.svelte'
export { cacheHeaders, headData, pageSources, renderServerIsland, resolvePage, sitemapXml } from '@shadestack/render'
export type { HeadData, HeadInput, LibraryComponent, RenderInput, RenderResult, ResolvedNode } from '@shadestack/render'
export type { CodeComponents } from './types.ts'
export { PREVIEW_MESSAGES, readPreview } from '@shadestack/client/preview'
export type { PreviewRead } from '@shadestack/client/preview'

/** The site client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token): pass `env` from `$env/dynamic/private`.
 * `Collections`: the collection types `shade-types` writes (`shadeFromEnv<ShadeCollections>()`). */
export function shadeFromEnv<Collections extends object = Record<never, never>>(env: Record<string, string | undefined>): SiteClient<Collections> {
  return fromEnv<Collections>(env)
}

/**
 * The published page at a rest route's path (`src/routes/[...slug]`: `params.slug`, segments joined by `/`), or null
 * when there is none or a segment is malformed (throw `error(404)`). An empty path is the home page.
 */
export function findPage(client: SiteClient, path: string | undefined, locale?: string): Promise<PublishedPage | null> {
  return findPageAt(client, (path ?? '').split('/'), locale)
}

/**
 * A prerendered page's server islands (resolved with `serverIslands: 'defer'`) sealed into their placeholders with
 * `SHADE_ISLAND_SECRET`, in its `load` function (`env`: `$env/static/private` while prerendering, as
 * `import * as env`): `ShadeTree` renders the placeholders and fills each for the visitor from the island route
 * (`serverIslandRoute`). Throws without the secret.
 */
export function deferServerIslands(result: RenderResult, env: IslandEnv): Promise<RenderResult> {
  return defer(result, env)
}

/**
 * The island route, a `RequestHandler`: `export const GET = serverIslandRoute(env)` (`$env/dynamic/private`) in
 * `src/routes/shade-island/+server.ts`, with `export const prerender = false`. It renders a deferred server island for
 * the visitor asking (their sign-in cookie, the account API at `SHADE_API_URL` or `SHADE_ACCOUNT_URL`), never cached.
 */
export function serverIslandRoute(env: IslandEnv): (event: { request: Request }) => Promise<Response> {
  const answer = islandRoute(env)
  return event => answer(event.request)
}

/**
 * Keeps a page that is the visitor's own (`result.personal`: a server island rendered for them) out of every shared
 * cache: `shadeNoStore(result, setHeaders)` in the `load` function sends it, and its `__data.json`, with
 * `Cache-Control: private, no-store` (`cacheHeaders(result)`). Gives the result back; `ShadeTree` tells once, on the
 * server, of a personal result this never saw.
 */
export function shadeNoStore<Result extends Pick<RenderResult, 'personal'>>(result: Result, setHeaders: (headers: Record<string, string>) => void): Result {
  const headers = cacheHeaders(result)
  if (!Object.keys(headers).length) return result
  setHeaders(headers)
  keep(result)
  return result
}
