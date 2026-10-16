import { Hono } from 'hono'
import { logger } from 'hono/logger'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import type { AppEnv } from '../http/env'
import { onError } from '../http/errors'
import { apiRoutes } from '../routes/api'
import { mcpRoutes } from '../routes/mcp'
import { dataRoutes } from '../routes/data'
import { contentRoutes } from '../routes/content'
import { visitorRoutes } from '../routes/visitor'
import { adminRoutes, webRoutes } from '../routes/web'
import type { Runtime } from './runtime'

/**
 * Builds the HTTP app for this process's role (decision 0033): the app-wide middleware, then the route groups the
 * role serves. Each group brings its own middleware (routes/*.ts).
 *
 * admin role  — routes/api.ts (editors, session cookie; plus the plugins' editor routes), routes/content.ts (read
 *               API, read token), routes/mcp.ts (mcp token), and routes/web.ts: the uploads, the admin's icons and
 *               the admin screens' files.
 * public role — routes/visitor.ts (visitors, CORS for the site origin; plus the plugins' visitor routes).
 * all         — both, for development and small sites.
 */
export function createApp(runtime: Runtime): Hono<AppEnv> {
  const { config } = runtime
  const app = new Hono<AppEnv>()

  app.use(requestId())
  app.use(logger())
  // API answers are data, so their policy loads nothing. Media may be loaded by the site's /preview, which runs on
  // the site's origin (uploads set their own policy); everything else is same-origin. The admin's pages get their
  // policy, with the hashes of their inline scripts, from the action that serves them (http/controllers/admin.ts).
  const secure = secureHeaders({ contentSecurityPolicy: { defaultSrc: ['\'none\''], frameAncestors: ['\'none\''] } })
  const secureMedia = secureHeaders({ crossOriginResourcePolicy: 'cross-origin' })
  const secureAdmin = secureHeaders({ xFrameOptions: 'DENY' })
  app.use(async (c, next) => {
    const path = c.req.path
    // Media, and the analytics script other sites load (decision 0041), may be used by other origins.
    if (path.startsWith('/uploads/') || path.endsWith('/visitor/analytics/script.js')) return secureMedia(c, next)
    await (path === '/health' || path === '/api' || path.startsWith('/api/') ? secure : secureAdmin)(c, next)
    // A plugin's cross-origin public route (decision 0047), after the headers above were set.
    if (c.var.crossOrigin) c.res.headers.set('Cross-Origin-Resource-Policy', 'cross-origin')
  })
  app.use(async (c, next) => {
    c.set('runtime', runtime)
    await next()
  })
  app.onError(onError)
  app.notFound(c => c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404))

  webRoutes(app, config)
  if (config.servePublic) visitorRoutes(app, config)
  if (config.serveAdmin) {
    apiRoutes(app, config)
    contentRoutes(app, config)
    dataRoutes(app, config)
    mcpRoutes(app, config)
  }
  // Last: every GET no route answered is the admin's (its files, or its page).
  adminRoutes(app, config)

  return app
}
