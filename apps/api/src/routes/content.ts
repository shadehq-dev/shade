import { PublicEntryListQuery } from '@shadestack/core/schema'
import { pluginReadPath, pluginReadRoutes } from '@shadestack/core/services'
import type { Hono } from 'hono'
import type { Config } from '../config'
import * as pluginPackages from '../http/controllers/plugin-packages'
import * as read from '../http/controllers/content'
import type { AppEnv } from '../http/env'
import { withToken } from '../http/middleware/auth'
import { defaultBodyLimit } from '../http/middleware/body-limit'
import { doc, routes, type DescribedRoute, type RouteGroup } from '../http/router'

/**
 * The read API for the site build and the /preview server (admin role: build traffic, not visitor traffic). Every
 * route needs a read- or build-scope API token; no cookies are read. Served at `/api/v1/content` (described in the
 * OpenAPI document, decision 0004; `/api/v1/public` until cleanup step 7c). Core's routes first; then the read models
 * plugins add through the read API's manifest part (decision 0013), each under its plugin's prefix (`/api/v1/content/<plugin>/…`),
 * with the same token, limits and caching.
 */
export function contentRoutes(app: Hono<AppEnv>, config: Config, document?: DescribedRoute[]): void {
  const middleware = [defaultBodyLimit(config), withToken('read')]
  define(routes(app, { prefix: '/api/v1/content', middleware, ...(document ? { document: { routes: document, tag: 'Content', auth: 'readToken' } } : {}) }))
  // The plugins' read models are described as the plugins loaded at start declare them (whether on or off).
  if (document) {
    for (const { plugin, route } of pluginReadRoutes()) {
      document.push({ method: 'GET', path: `/api/v1/content${pluginReadPath(plugin, route.path)}`, tag: 'Content', auth: 'readToken', doc: { summary: route.summary, ...(route.query ? { query: route.query } : {}) } })
    }
  }
}

function define(group: RouteGroup): void {
  group
    .get('/site', doc({ summary: 'The site: name, languages, settings, and what plugins add (navigation, footer, theme)', query: read.Locale }), read.site)
    .get('/blocks', doc({ summary: 'Every block type with its fields, variants and its props as JSON Schema, for rendering block trees in other frameworks' }), read.blocks)
    .get('/media', doc({ summary: 'Media items by id, with their sizes and alt text', query: read.MediaIds }), read.media)
    .get('/data/:name', doc({ summary: 'Items of a data source for a data block, and how to show their fields', query: read.DataQuery }), read.data)
    .get('/plugin-sites', doc({ summary: 'The site parts of installed plugin packages (their site and shared sources), for the site build' }), pluginPackages.site)
    .get('/collections/:slug', doc({ summary: 'Published entries of a collection with a public API', query: PublicEntryListQuery }), read.entries)
    .get('/collections/:slug/:idOrSlug', doc({ summary: 'One published entry by id or slug', query: read.Locale }), read.entry)
    // Whatever else is asked: a plugin's read model under its prefix, or 404.
    .get('/*', read.pluginRead)
}
