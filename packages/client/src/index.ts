/**
 * `@shadestack/client`: SHADE for a site in any framework (decision 0017). Framework-free: the framework packages
 * (`@shadestack/astro`, `@shadestack/next`, `@shadestack/sveltekit`, `@shadestack/nuxt`) build on it.
 *
 * This entry needs none of the website editor's packages:
 * - `createShadeClient({ baseUrl, token })`: the typed read client for core's `/api/v1/content` (a read token).
 * - `callAccountRoute(plugin, path, options)`: a plugin's public and user routes from the visitor's browser, with their
 *   session cookie (decision 0011).
 * - `reportErrors({ accountUrl })`: the site's browser errors to SHADE's error log; off until the site calls it.
 *
 * A site whose pages the website plugin keeps installs `@shadestack/render`, `@shadestack/tree` and
 * `@shadestack/interactions` too (optional peer dependencies) for the other entries:
 * - `@shadestack/client/render`: the site client (`createSiteClient`, `shadeFromEnv`), a page by its path
 *   (`findPage`, `slugOfSegments`), rendering a published page, and the theme as CSS (`themeToCss`, `fontFacesCss`).
 * - `@shadestack/client/canvas`: the website editor's canvas on the site's edit route (decision 0021).
 */
export { createShadeClient, ShadeApiError } from '@shadestack/core/sdk'
export type { CollectionClient, CollectionListOptions, SearchOptions, ShadeClient, ShadeClientOptions } from '@shadestack/core/sdk'
export type { SearchHighlight, SearchHit, SearchResult } from '@shadestack/core/schema'
export type { ContentPreview, PublishedEntry } from '@shadestack/core/schema'
export type { DataItem, DataResult, ImageValue, ItemField, LinkValue, PublishedMedia, PublishedPageSummary, PublishedSiteData } from '@shadestack/core/schema'
export { callAccountRoute } from './account.ts'
export type { AccountCallOptions } from './account.ts'
export { reportErrors } from './errors.ts'
export type { ReportErrorsOptions } from './errors.ts'
