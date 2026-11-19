/**
 * `@shadestack/render`: the website editor's rendering core (decision 0017, editor plan B4). Framework-free; the
 * framework packages (`@shadestack/astro`, `@shadestack/next`, `@shadestack/nuxt`, `@shadestack/sveltekit`) render what it
 * gives with their own components.
 *
 * - `resolvePage(input)`: a stored tree (`@shadestack/tree`), its components, the page's entry, the site, the visitor's
 *   projection (server islands only), the data sources' items and the language in; a resolved tree of plain elements,
 *   the client islands' data, the style classes used and the issues out (resolve.ts, resolved.ts).
 * - `renderServerIsland(payload, { visitor })`: a deferred server island for one request, its payload read with
 *   `serverIslandPayload(result, key)` (never part of the result's data); `cacheHeaders(result)` for a page that is
 *   the visitor's own (`personal`). Outside Astro, `sealServerIslands(result, secret)` seals each payload into its
 *   placeholder for a static page and `openServerIsland(token, secret)` opens it on the site's own route.
 * - `createIsland(data)`, `listenIsland(root, island)`: the client islands' runtime: state, view, events and actions;
 *   `@shadestack/render/island` is that runtime alone, for the browser.
 * - `sanitizeEmbed(html)`: a raw HTML embed as elements, from a strict allow-list.
 * - `headData(input)`: title, description, canonical, hreflang, Open Graph and structured data (JSON-LD), checked,
 *   for each framework's head API; `sitemapXml(entries)` for a sitemap.
 * - `WIDGETS`: SHADE's accessible widgets' interfaces (`shade:dialog`, `shade:tabs`…); their behaviour is
 *   `@shadestack/render/dom`'s `defineWidgets()`.
 * - `pageSources(tree, components)`: the data sources to fetch before rendering.
 * - `toHtml`, `pageHtml`: the core's own HTML, which the conformance suite (`@shadestack/render/conformance`) holds every
 *   renderer to. Link `@shadestack/render/render.css` once.
 * - The content API's page shapes the website plugin gives (`PublishedPage`, `PublishedLayout`, `PublishedPart`,
 *   `PublishedComponent`, `PublishedSeo`, `PublishedTheme`) with `sourceItemValue` for a data source's items (alone,
 *   for the plugin that gives them: `@shadestack/render/published`), and the theme as CSS (`themeToCss`, `fontFacesCss`).
 */
export * from './resolved.ts'
export { accountLink, accountStep, forgetAccountLink, type AccountAnswer, type SignedInAccount } from './account.ts'
export * from './limits.ts'
export * from './attributes.ts'
export * from './html.ts'
export * from './issues.ts'
export * from './richtext.ts'
export * from './properties.ts'
export * from './tokenize.ts'
export * from './sanitize.ts'
export * from './template.ts'
export * from './island.ts'
export * from './island-script.ts'
export * from './widgets.ts'
export * from './resolve.ts'
export * from './head.ts'
export * from './sources.ts'
export * from './sitemap.ts'
export * from './page.ts'
export * from './defer.ts'
export * from './seal.ts'
export * from './published.ts'
// The theme as CSS, for a site the website plugin keeps (`PublishedTheme`): `@shadestack/styles`' own.
export { fontFacesCss, themeToCss, type FontFace, type ThemeInput } from '@shadestack/styles'
