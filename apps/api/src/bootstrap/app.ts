import { Hono } from 'hono'
import { logger } from 'hono/logger'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import type { AppEnv } from '../http/env'
import { onError } from '../http/errors'
import { apiRoutes } from '../routes/api'
import { mcpRoutes } from '../routes/mcp'
import { publicRoutes } from '../routes/public'
import { visitorRoutes } from '../routes/visitor'
import { webRoutes } from '../routes/web'
import type { Runtime } from './runtime'

/**
 * Builds the HTTP app for this process's role (decision 0033): the app-wide middleware, then the route groups the
 * role serves. Each group brings its own middleware (routes/*.ts).
 *
 * admin role  — routes/api.ts (editors, session cookie; plus the plugins' editor routes), routes/public.ts (read
 *               API, read token), routes/mcp.ts (mcp token) and the uploads (routes/web.ts).
 * public role — routes/visitor.ts (visitors, CORS for the site origin; plus the plugins' visitor routes).
 * all         — both, for development and small sites.
 */
export function createApp(runtime: Runtime): Hono<AppEnv> {
  const { config } = runtime
  const app = new Hono<AppEnv>()

  app.use(requestId())
  app.use(logger())
  // Media may be loaded by the site's /preview, which runs on the site's origin; everything else is same-origin.
  // API answers are data, so their policy loads nothing (uploads set their own). The admin screens' policy is
  // set where Nuxt renders them (apps/admin/server/plugins/security-headers.ts).
  const secure = secureHeaders({ contentSecurityPolicy: { defaultSrc: ['\'none\''], frameAncestors: ['\'none\''] } })
  const secureMedia = secureHeaders({ crossOriginResourcePolicy: 'cross-origin' })
  app.use((c, next) => (c.req.path.startsWith('/uploads/') ? secureMedia : secure)(c, next))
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
    publicRoutes(app, config)
    mcpRoutes(app, config)
  }

  return app
}
