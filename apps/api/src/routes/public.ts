import { PublicEntryListQuery, ReportBuildInput } from '@shadecms/shade/schema'
import type { Hono } from 'hono'
import type { Config } from '../config'
import * as deploys from '../http/controllers/deploys'
import * as pluginPackages from '../http/controllers/plugin-packages'
import * as read from '../http/controllers/public'
import type { AppEnv } from '../http/env'
import { withToken } from '../http/middleware/auth'
import { defaultBodyLimit } from '../http/middleware/body-limit'
import { doc, routes, type DescribedRoute, type RouteGroup } from '../http/router'

/**
 * The read API for the site build and the /preview server (admin role: build traffic, not visitor traffic). Every
 * route needs a read- or build-scope API token (reporting builds: build only); no cookies are read. Served at
 * `/api/v1/public` (described in the OpenAPI document, decision 0039) and at `/api/public`, kept for sites built before.
 */
export function publicRoutes(app: Hono<AppEnv>, config: Config, document?: DescribedRoute[]): void {
  const middleware = [defaultBodyLimit(config), withToken('read')]
  define(routes(app, { prefix: '/api/v1/public', middleware, ...(document ? { document: { routes: document, tag: 'Public', auth: 'readToken' } } : {}) }))
  define(routes(app, { prefix: '/api/public', middleware }))
}

function define(group: RouteGroup): void {
  group
    .get('/site', doc({ summary: 'The site: name, languages, navigation, footer, theme and settings', query: read.Locale }), read.site)
    .get('/blocks', doc({ summary: 'Every block type with its fields, variants and its props as JSON Schema, for rendering block trees in other frameworks' }), read.blocks)
    .get('/theme.css', doc({ summary: 'The theme as CSS variables, with the web fonts (text/css)' }), read.themeCss)
    .get('/pages', doc({ summary: 'Every published page: id, slug, path and when it changed' }), read.pages)
    .get('/pages/by-slug', doc({ summary: 'One published page with its blocks; no slug for the home page', query: read.BySlug }), read.page)
    .get('/redirects', doc({ summary: 'Every redirect' }), read.redirects)
    .get('/media', doc({ summary: 'Media items by id, with their sizes and alt text', query: read.MediaIds }), read.media)
    .get('/preview', doc({ summary: 'A draft page for the preview, with a signed preview token', query: read.PreviewQuery }), read.preview)
    .get('/data/:name', doc({ summary: 'Items of a data source for a data block, and how to show their fields', query: read.DataQuery }), read.data)
    .get('/plugin-sites', doc({ summary: 'The site parts of installed plugin packages (their site and shared sources), for the site build' }), pluginPackages.site)
    .get('/collections/:slug', doc({ summary: 'Published entries of a collection with a public API', query: PublicEntryListQuery }), read.entries)
    .get('/collections/:slug/:idOrSlug', doc({ summary: 'One published entry by id or slug', query: read.Locale }), read.entry)
    .post('/deploys/report', doc({ summary: 'The site builder reports the outcome of a build (build tokens only)', body: ReportBuildInput }), deploys.report)
}
