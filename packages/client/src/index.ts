/**
 * `@shadestack/client`: SHADE for a site in any framework (decision 0017). Framework-free: the framework packages
 * (`@shadestack/astro`, `@shadestack/next`, `@shadestack/sveltekit`, `@shadestack/nuxt`) build on it.
 *
 * - `createShadeClient({ baseUrl, token })`: the typed read client for `/api/v1/content` (a read token).
 * - `prepareBlocks(content, { templates, preview })`: a page's blocks ready to render.
 * - `themeToCss(theme)` and `fontFacesCss(faces)`: the theme as CSS variables, as SHADE's own site uses it.
 * - `resolveLink` and `resolveImage`: links and images of block props, with the page's `links` and `media`.
 * - `blockHtml`, `layoutElement` and `richTextToHtml`: SHADE's content blocks as safe HTML, styled by
 *   `@shadestack/client/blocks.css` with the theme's variables; the framework packages render with them.
 * - `callUserRoute(plugin, path, options)`: a plugin's public and user routes from the visitor's browser, with their
 *   session cookie (decision 0011).
 * - `reportErrors({ userUrl })`: the site's browser errors to SHADE's error log; off until the site calls it.
 * - `@shadestack/client/preview`: the preview bridge to SHADE's visual editor.
 */
export { createShadeClient, ShadeApiError } from '@shadestack/core/sdk'
export type { CollectionClient, CollectionListOptions, ShadeClient, ShadeClientOptions } from '@shadestack/core/sdk'
export { expandTemplate, fontFacesCss, mainHeadingBlock, resolveImage, resolveLink, themeToCss } from '@shadestack/core/blocks'
export type { BlockTemplates, PublishedBlockType, RenderContext, ResolvedLink } from '@shadestack/core/blocks'
export type { BlockNode, DataItem, DataResult, ImageValue, ItemField, LinkValue, PublishedMedia, PublishedPage, PublishedPageSummary, PublishedSiteData } from '@shadestack/core/schema'
export { prepareBlocks } from './blocks'
export { findPage, shadeFromEnv, slugOfSegments } from './pages'
export type { PrepareOptions, RenderBlock } from './blocks'
export { blockHtml, escapeHtml, htmlContext, iconsFrom, imageHtml, layoutElement, richTextToHtml, safeHref } from './html'
export type { IconSet, ImageOptions, LayoutElement } from './html'
export type { HtmlContext } from './html'
export { callUserRoute } from './user'
export type { UserCallOptions } from './user'
export { reportErrors } from './errors'
export type { ReportErrorsOptions } from './errors'
