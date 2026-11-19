import { ContentPreviewQuery, PublishedEntryListQuery, SearchQuery } from '@shadestack/core/schema'
import { countRequests } from '../http/middleware/usage.ts'
import { pluginReadPath, pluginReadRoutes } from '@shadestack/core/services'
import type { Hono, MiddlewareHandler } from 'hono'
import type { Config } from '../config.ts'
import * as pluginPackages from '../http/controllers/plugin-packages.ts'
import * as read from '../http/controllers/content.ts'
import type { AppEnv } from '../http/env.ts'
import { readTokenOnly, withToken } from '../http/middleware/auth.ts'
import { defaultBodyLimit } from '../http/middleware/body-limit.ts'
import { featureOn } from '../http/middleware/features.ts'
import { LIMITS } from '../http/limits.ts'
import { applyRateLimit, rateLimit } from '../http/middleware/protection.ts'
import { doc, routes, type DescribedRoute, type RouteGroup } from '../http/router.ts'

/** A list's `search` costs what `/search` costs: it counts against the same limit per token (decision 0005 point 12). */
const listSearchLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.query('search')) await applyRateLimit(c, LIMITS.contentSearch)
  return next()
}

/**
 * The read API for frontends: their builds, the /preview server and server-rendered pages. Every route needs a read-
 * or build-scope API token; no cookies are read, and no file is opened (media are answered as addresses). The `admin`
 * container role serves all of it; the `public` role (`role: 'public'`, decision 0002 point 3) serves it to read tokens
 * only, without the build's `/plugin-sites`, so a server-rendered site never loads the admin's container. Served at
 * `/api/v1/content` (described in the OpenAPI document, decision 0004; `/api/v1/public` until cleanup step 7c). Core's routes first; then the read models
 * plugins add through the read API's manifest part (decision 0013), each under its plugin's prefix (`/api/v1/content/<plugin>/…`),
 * with the same token, limits and caching.
 */
export function contentRoutes(app: Hono<AppEnv>, config: Config, document?: DescribedRoute[], role: 'admin' | 'public' = 'admin'): void {
  // Every request counts toward the monthly API requests (decision 0002 point 17), before its token is read.
  const middleware = [countRequests(), privateNoStore, defaultBodyLimit(config), withToken('content'), ...(role === 'public' ? [readTokenOnly] : [])]
  define(routes(app, { prefix: '/api/v1/content', middleware, ...(document ? { document: { routes: document, tag: 'Content', auth: 'readToken' } } : {}) }), role)
  // The plugins' read models are described as the plugins loaded at start declare them (whether on or off).
  if (document) {
    for (const { plugin, route } of pluginReadRoutes()) {
      document.push({ method: 'GET', path: `/api/v1/content${pluginReadPath(plugin, route.path)}`, tag: 'Content', auth: 'readToken', doc: { summary: route.summary, ...(route.query ? { query: route.query } : {}) } })
    }
  }
}

/**
 * The content API is build traffic behind a token (decision 0017 point 11.4): its answers are never kept by a shared
 * cache (`private, no-store`), so a CDN in front of the API never hands one to anyone else. A plugin's read model sets
 * its own `no-store`, kept as it is.
 */
const privateNoStore: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next()
  if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', 'private, no-store')
}

function define(group: RouteGroup, role: 'admin' | 'public'): void {
  group
    .get('/site', doc({ summary: 'The site: name, languages, settings, and what plugins add (navigation, footer, theme)', query: read.Locale }), read.site)
    .get('/media', doc({ summary: 'Media items by id, with their sizes and alt text', query: read.MediaIds }), read.media)
    .get('/data/:name', doc({ summary: 'Items of a data source for a loop on a page, and how to show their fields', query: read.DataQuery }), featureOn('data'), read.data)
  // The build's own route: on the admin role only.
  if (role === 'admin') group.get('/plugin-sites', doc({ summary: 'The site parts of server packages (their site and shared sources), for the site build' }), pluginPackages.site)
  group
    .get('/search', doc({ summary: 'Full-text search over published entries of collections with a public API, with highlights', query: SearchQuery }), featureOn('search'), rateLimit(LIMITS.contentSearch), read.search)
    .get('/collections/:slug', doc({ summary: 'Published entries of a collection with a public API', query: PublishedEntryListQuery }), listSearchLimit, read.entries)
    .get('/collections/:slug/:idOrSlug', doc({ summary: 'One published entry by id or slug', query: read.Locale }), read.entry)
    // Core previews (C14): what a preview link shows, a draft or a version set, in the published shapes. The token travels
    // in the query, which no log keeps (the request log names the route's pattern only).
    .get('/preview', doc({ summary: 'What a preview link shows: an entry\'s draft or a version set, in the published shapes', query: ContentPreviewQuery }), read.preview)
    // Whatever else is asked: a plugin's read model under its prefix, or 404.
    .get('/*', read.pluginRead)
}
