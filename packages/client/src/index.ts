/**
 * `@shadestack/client`: SHADE for a site in any framework (decision 0017). Framework-free: the framework packages
 * (`@shadestack/astro`, `@shadestack/next`, `@shadestack/sveltekit`, `@shadestack/nuxt`) build on it.
 *
 * - `createShadeClient({ baseUrl, token })`: the typed read client for `/api/v1/content` (a read token).
 * - `themeToCss(theme)` and `fontFacesCss(faces)`: the theme as CSS variables, as SHADE's own site uses it.
 * - `findPage`, `shadeFromEnv` and `slugOfSegments`: a page by its path, for a framework's catch-all route.
 * - `callUserRoute(plugin, path, options)`: a plugin's public and user routes from the visitor's browser, with their
 *   session cookie (decision 0011).
 * - `reportErrors({ userUrl })`: the site's browser errors to SHADE's error log; off until the site calls it.
 * - `@shadestack/client/canvas`: the website editor's canvas on the site's edit route (decision 0021).
 *
 * Pages are node trees, which `@shadestack/render` resolves and each framework package renders (decision 0017).
 */
export { createShadeClient, ShadeApiError } from '@shadestack/core/sdk'
export type { CollectionClient, CollectionListOptions, ShadeClient, ShadeClientOptions } from '@shadestack/core/sdk'
export { fontFacesCss, themeToCss } from '@shadestack/core/schema'
export type { DataItem, DataResult, ImageValue, ItemField, LinkValue, PublishedMedia, PublishedPage, PublishedPageSummary, PublishedSiteData } from '@shadestack/core/schema'
export { findPage, hasMainHeading, shadeFromEnv, slugOfSegments } from './pages'
export { callUserRoute } from './user'
export type { UserCallOptions } from './user'
export { reportErrors } from './errors'
export type { ReportErrorsOptions } from './errors'
