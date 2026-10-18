/**
 * `@shadecms/client`: SHADE for a site in any framework (decision 0042). Framework-free: the framework packages
 * (`@shadecms/astro`, `@shadecms/next`, `@shadecms/sveltekit`, `@shadecms/nuxt`) build on it.
 *
 * - `createShadeClient({ baseUrl, token })`: the typed read client for `/api/v1/content` (a read token).
 * - `prepareBlocks(content, { templates, preview })`: a page's blocks ready to render.
 * - `themeToCss(theme)` and `fontFacesCss(faces)`: the theme as CSS variables, as SHADE's own site uses it.
 * - `resolveLink` and `resolveImage`: links and images of block props, with the page's `links` and `media`.
 * - `blockHtml`, `layoutElement` and `richTextToHtml`: SHADE's content blocks as safe HTML, styled by
 *   `@shadecms/client/blocks.css` with the theme's variables; the framework packages render with them.
 * - `callVisitorRoute(plugin, path, options)`: a plugin's visitor routes from the visitor's browser, with their
 *   session cookie (decision 0053).
 * - `reportErrors({ visitorUrl })`: the site's browser errors to SHADE's error log; off until the site calls it.
 * - `@shadecms/client/preview`: the preview bridge to SHADE's visual editor.
 */
export { createShadeClient, ShadeApiError } from '@shadecms/shade/sdk'
export type { CollectionClient, CollectionListOptions, ShadeClient, ShadeClientOptions } from '@shadecms/shade/sdk'
export { expandTemplate, fontFacesCss, mainHeadingBlock, resolveImage, resolveLink, themeToCss } from '@shadecms/shade/blocks'
export type { BlockTemplates, PublicBlockType, RenderContext, ResolvedLink } from '@shadecms/shade/blocks'
export type { BlockNode, DataItem, DataResult, ImageValue, ItemField, LinkValue, PublicMedia, PublicPage, PublicPageSummary, PublicSiteData } from '@shadecms/shade/schema'
export { prepareBlocks } from './blocks'
export { findPage, shadeFromEnv, slugOfSegments } from './pages'
export type { PrepareOptions, RenderBlock } from './blocks'
export { blockHtml, escapeHtml, htmlContext, iconsFrom, imageHtml, layoutElement, richTextToHtml, safeHref } from './html'
export type { IconSet, ImageOptions, LayoutElement } from './html'
export type { HtmlContext } from './html'
export { callVisitorRoute } from './visitor'
export type { VisitorCallOptions } from './visitor'
export { reportErrors } from './errors'
export type { ReportErrorsOptions } from './errors'
