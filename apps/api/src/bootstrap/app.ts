import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import type { AppEnv } from '../http/env.ts'
import { UNREADY_HEADER, unreadyOf } from './lifecycle.ts'
import { closeRequestSteps } from '../http/context.ts'
import { maintenanceGate } from '../http/middleware/maintenance.ts'
import { requestLog } from '../http/middleware/request-log.ts'
import { recordTokenRequests } from '../http/middleware/token-requests.ts'
import { onError } from '../http/errors.ts'
import { finishPluginAnswer } from '../http/plugin-answers.ts'
import { apiRoutes } from '../routes/api.ts'
import { mcpRoutes } from '../routes/mcp.ts'
import { dataRoutes } from '../routes/data.ts'
import { contentRoutes } from '../routes/content.ts'
import { accountRoutes } from '../routes/account.ts'
import { restoreAccountPrefix } from './account-prefix.ts'
import { adminRoutes, healthRoute, webRoutes } from '../routes/web.ts'
import type { Runtime } from './runtime.ts'

/**
 * Builds the HTTP app for this process's role (decision 0004): the app-wide middleware, then the route groups the
 * role serves. Each group brings its own middleware (routes/*.ts).
 *
 * admin role  — routes/api.ts (editors, session cookie; plus the plugins' editor routes), routes/content.ts (read
 *               API, read token), routes/mcp.ts (mcp token), and routes/web.ts: the uploads, the admin's icons and
 *               the admin screens' files.
 * public role — routes/account.ts (visitors, CORS for the site origin; plus the plugins' public and user routes), and
 *               routes/content.ts for read tokens only (server-rendered sites; the data API and MCP stay on admin).
 * worker role — `/health` and `/health/live` only (routes/web.ts `healthRoute`): it runs background work and serves nothing else.
 * all         — admin and public (and the background work): development, and the small profile
 *               (deploy/compose.small.yml, decision 0004 point 3).
 */
export function createApp(runtime: Runtime): Hono<AppEnv> {
  const { config } = runtime
  const app = new Hono<AppEnv>()

  // The request's id, its async context and its one JSON log line (decision 0018 point 11).
  app.use(requestLog(config.SHADE_TRUST_PROXY_IDS))
  // API answers are data, so their policy loads nothing. Media may be loaded by the site's /preview, which runs on
  // the site's origin (uploads set their own policy); everything else is same-origin. The admin's pages get their
  // policy, with the hashes of their inline scripts, from the action that serves them (http/controllers/admin.ts).
  const secure = secureHeaders({ contentSecurityPolicy: { defaultSrc: ['\'none\''], frameAncestors: ['\'none\''] } })
  const secureMedia = secureHeaders({ crossOriginResourcePolicy: 'cross-origin' })
  const secureAdmin = secureHeaders({ xFrameOptions: 'DENY' })
  app.use(async (c, next) => {
    const path = c.req.path
    // Media may be used by other origins (the site's /preview, other frontends).
    if (path.startsWith('/uploads/')) return secureMedia(c, next)
    await (path === '/health' || path === '/health/live' || path === '/api' || path.startsWith('/api/') ? secure : secureAdmin)(c, next)
    // A plugin's cross-origin public route (decision 0013), after the headers above were set.
    if (c.var.crossOrigin) c.res.headers.set('Cross-Origin-Resource-Policy', 'cross-origin')
    // A page SHADE serves on the API with its own policy (a signed link's page), which loads only what its policy names.
    if (c.var.pagePolicy) c.res.headers.set('content-security-policy', c.var.pagePolicy)
    // A plugin route's answer, last of all: SHADE's Cache-Control from the route, nosniff, and the policy (the SVG
    // one for an SVG), replacing what the handler or the sandbox sent (decision 0013 point 18).
    if (c.var.pluginAnswer) finishPluginAnswer(c.var.pluginAnswer, c.req, c.res)
  })
  app.use(async (c, next) => {
    c.set('runtime', runtime)
    await next()
  })
  // What a request keeps (a plugin's capability state, a member's groups) is dropped once it is answered.
  app.use(closeRequestSteps)
  // Each call of an API token, once answered, for its recent calls (decision 0010 point 14).
  app.use(recordTokenRequests())
  // The server listens before start-up is done, so `/health` can say not ready (decision 0004 point 13.2): nothing else is served yet.
  app.use(async (c, next) => {
    if (!runtime.lifecycle.starting || c.req.path === '/health' || c.req.path === '/health/live') return next()
    return c.json({ error: { code: 'UNAVAILABLE', message: 'SHADE is starting up. Try again in a moment.', key: 'api.errors.starting' } }, 503, { 'Retry-After': '5', [UNREADY_HEADER]: unreadyOf(runtime.lifecycle) ?? 'starting' })
  })
  // Maintenance mode (decision 0004 point 14.7): one gate before every route but the always-open ones.
  app.use(maintenanceGate())
  app.onError(onError)
  app.notFound(c => c.json({ error: { code: 'NOT_FOUND', message: 'Not found', key: 'common.errors.notFound' } }, 404))

  // The worker container role (decision 0004 point 3): its health check and nothing else.
  if (config.healthOnly) {
    healthRoute(app, config)
    return app
  }
  webRoutes(app, config)
  if (config.servePublic) accountRoutes(app, config)
  // A proxy that strips the account prefix on its way to the public role: put it back (bootstrap/account-prefix.ts).
  if (config.servePublic && !config.serveAdmin) restoreAccountPrefix(app)
  // The content API: all of it on admin (and all), to read tokens only on public (decision 0004 point 3).
  if (config.servePublic && !config.serveAdmin) contentRoutes(app, config, undefined, 'public')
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
