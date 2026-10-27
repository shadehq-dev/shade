import { findPage as findPageAt, shadeFromEnv as fromEnv, type PublishedPage, type ShadeClient } from '@shadestack/client'

/**
 * `@shadestack/next`: SHADE for a Next.js site (decision 0017).
 * - `ShadeBlocks`: a page's blocks, as a server component; a site's own components per block type.
 * - `ShadeTree`: a page of the new website editor, resolved by `@shadestack/render`'s `resolvePage` (decision 0017), with
 *   its client islands as client components; `shadeMetadata(headData(…))` for `generateMetadata`, `ShadeJsonLd` for
 *   its structured data, `await shadeNoStore(result)` for a page that is the visitor's own.
 * - `@shadestack/next/preview`: `ShadePreview`, the draft in SHADE's visual editor (a client component).
 * - `shadeFromEnv()` and `findPage()`: the read client and a page for a catch-all route.
 * - Everything of `@shadestack/client`. Import `@shadestack/client/blocks.css` once, and the theme's CSS
 *   (`themeToCss(site.theme)`) in the root layout.
 */
export * from '@shadestack/client'
export { ShadeBlocks } from './blocks'
export type { ShadeBlockProps, ShadeBlocksProps, ShadeComponents } from './blocks'
export { ShadeJsonLd, shadeMetadata, shadeNoStore, ShadeTree } from './tree'
export type { ShadeMetadata } from './tree'
export type { CodeComponent, CodeComponents } from './nodes'
export { ShadeClientIsland, ShadeWidgets } from './island'
export { cacheHeaders, headData, pageSources, renderServerIsland, resolvePage, sitemapXml } from '@shadestack/render'
export type { HeadData, HeadInput, LibraryComponent, RenderInput, RenderResult, ResolvedNode } from '@shadestack/render'

/** The read client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only. */
export function shadeFromEnv(env: Record<string, string | undefined> = process.env): ShadeClient {
  return fromEnv(env)
}

/**
 * The published page at a catch-all route's segments (`app/[[...slug]]/page.tsx`: `params.slug`), or null when there
 * is none or a segment is malformed (call `notFound()`). No segments is the home page.
 */
export function findPage(client: ShadeClient, segments: readonly string[] | undefined, locale?: string): Promise<PublishedPage | null> {
  return findPageAt(client, segments ?? [], locale)
}
