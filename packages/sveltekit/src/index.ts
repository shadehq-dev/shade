import { findPage as findPageAt, shadeFromEnv as fromEnv, type PublicPage, type ShadeClient } from '@shadecms/client'

/**
 * `@shadecms/sveltekit`: SHADE for a SvelteKit site (decision 0042).
 * - `ShadeBlocks`: a page's blocks; a site's own components per block type.
 * - `ShadePreview`: the draft in SHADE's visual editor.
 * - `shadeFromEnv(env)` (pass `$env/dynamic/private`) and `findPage()` for a catch-all route (`[...slug]`).
 * - Everything of `@shadecms/client`. Import `@shadecms/client/blocks.css` once, and the theme's CSS
 *   (`themeToCss(site.theme)`) in the root layout.
 */
export * from '@shadecms/client'
export { default as ShadeBlocks } from './ShadeBlocks.svelte'
export { default as ShadePreview } from './ShadePreview.svelte'
export type { ShadeBlockProps, ShadeBlocksProps, ShadeComponents, ShadePreviewProps } from './types'

/** The read client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token): pass `env` from `$env/dynamic/private`. */
export function shadeFromEnv(env: Record<string, string | undefined>): ShadeClient {
  return fromEnv(env)
}

/**
 * The published page at a rest route's path (`src/routes/[...slug]`: `params.slug`, segments joined by `/`), or null
 * when there is none or a segment is malformed (throw `error(404)`). An empty path is the home page.
 */
export function findPage(client: ShadeClient, path: string | undefined, locale?: string): Promise<PublicPage | null> {
  return findPageAt(client, (path ?? '').split('/'), locale)
}
