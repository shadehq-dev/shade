/**
 * `@shadecms/render`: the website editor's rendering core (decision 0063, editor plan B4). Framework-free; the
 * framework packages (`@shadecms/astro`, `@shadecms/next`, `@shadecms/nuxt`, `@shadecms/sveltekit`) render what it
 * gives with their own components.
 *
 * - `resolvePage(input)`: a stored tree (`@shadecms/tree`), its components, the page's entry, the site, the visitor's
 *   projection (server islands only), the data sources' items and the language in; a resolved tree of plain elements,
 *   the client islands' data, the style classes used and the issues out (resolve.ts, resolved.ts).
 * - `renderServerIsland(payload, { visitor })`: a deferred server island for one request, its payload read with
 *   `serverIslandPayload(result, key)` (never part of the result's data); `cacheHeaders(result)` for a page that is
 *   the visitor's own (`personal`).
 * - `createIsland(data)`, `listenIsland(root, island)`: the client islands' runtime: state, view, events and actions;
 *   `@shadecms/render/island` is that runtime alone, for the browser.
 * - `sanitizeEmbed(html)`: a raw HTML embed as elements, from a strict allow-list.
 * - `headData(input)`: title, description, canonical, hreflang, Open Graph and structured data (JSON-LD), checked,
 *   for each framework's head API; `sitemapXml(entries)` for a sitemap.
 * - `WIDGETS`: SHADE's accessible widgets' interfaces (`shade:dialog`, `shade:tabs`…); their behaviour is
 *   `@shadecms/render/dom`'s `defineWidgets()`.
 * - `pageSources(tree, components)`: the data sources to fetch before rendering.
 * - `toHtml`, `pageHtml`: the core's own HTML, which the conformance suite (`@shadecms/render/conformance`) holds every
 *   renderer to. Link `@shadecms/render/render.css` once.
 */
export * from './resolved'
export * from './limits'
export * from './attributes'
export * from './html'
export * from './richtext'
export * from './properties'
export * from './tokenize'
export * from './sanitize'
export * from './template'
export * from './island'
export * from './widgets'
export * from './resolve'
export * from './head'
export * from './sources'
export * from './sitemap'
export * from './page'
