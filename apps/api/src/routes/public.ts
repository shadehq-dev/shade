import type { Hono } from 'hono'
import type { Config } from '../config'
import * as deploys from '../http/controllers/deploys'
import * as read from '../http/controllers/public'
import type { AppEnv } from '../http/env'
import { withToken } from '../http/middleware/auth'
import { defaultBodyLimit } from '../http/middleware/body-limit'
import { routes } from '../http/router'

/**
 * The read API for the site build and the /preview server (admin role: build traffic, not visitor traffic). Every
 * route needs a read-scope API token; no cookies are read.
 */
export function publicRoutes(app: Hono<AppEnv>, config: Config): void {
  routes(app, { prefix: '/api/public', middleware: [defaultBodyLimit(config), withToken('read')] })
    .get('/site', read.site)
    .get('/pages', read.pages)
    .get('/pages/by-slug', read.page)
    .get('/redirects', read.redirects)
    .get('/media', read.media)
    .get('/preview', read.preview)
    .get('/data/:name', read.data)
    .get('/collections/:slug', read.entries)
    .get('/collections/:slug/:idOrSlug', read.entry)
    .post('/deploys/report', deploys.report)
}
