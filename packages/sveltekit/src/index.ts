import { findPage as findPageAt, shadeFromEnv as fromEnv, type PublishedPage, type ShadeClient } from '@shadestack/client'

/**
 * `@shadestack/sveltekit`: SHADE for a SvelteKit site (decision 0017).
 * - `ShadeBlocks`: a page's blocks; a site's own components per block type.
 * - `ShadePreview`: the draft in SHADE's visual editor.
 * - `ShadeTree`: a page of the new website editor, resolved by `@shadestack/render`'s `resolvePage` (decision 0017), with
 *   its client islands hydrated by Svelte; `ShadeHead` writes its `headData` in `<svelte:head>`;
 *   `setHeaders(cacheHeaders(result))` in the `load` function for a page that is the visitor's own.
 * - `shadeFromEnv(env)` (pass `$env/dynamic/private`) and `findPage()` for a catch-all route (`[...slug]`).
 * - Everything of `@shadestack/client`. Import `@shadestack/client/blocks.css` once, and the theme's CSS
 *   (`themeToCss(site.theme)`) in the root layout.
 */
export * from '@shadestack/client'
export { default as ShadeBlocks } from './ShadeBlocks.svelte'
export { default as ShadePreview } from './ShadePreview.svelte'
export { default as ShadeTree } from './ShadeTree.svelte'
export { default as ShadeNode } from './ShadeNode.svelte'
export { default as ShadeHead } from './ShadeHead.svelte'
export { default as ShadeClientIsland } from './ShadeClientIsland.svelte'
export { cacheHeaders, headData, pageSources, renderServerIsland, resolvePage, sitemapXml } from '@shadestack/render'
export type { HeadData, HeadInput, LibraryComponent, RenderInput, RenderResult, ResolvedNode } from '@shadestack/render'
export type { CodeComponents, ShadeBlockProps, ShadeBlocksProps, ShadeComponents, ShadePreviewProps } from './types'

/** The read client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token): pass `env` from `$env/dynamic/private`. */
export function shadeFromEnv(env: Record<string, string | undefined>): ShadeClient {
  return fromEnv(env)
}

/**
 * The published page at a rest route's path (`src/routes/[...slug]`: `params.slug`, segments joined by `/`), or null
 * when there is none or a segment is malformed (throw `error(404)`). An empty path is the home page.
 */
export function findPage(client: ShadeClient, path: string | undefined, locale?: string): Promise<PublishedPage | null> {
  return findPageAt(client, (path ?? '').split('/'), locale)
}
