import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { withSession, withToken } from './http/auth'
import type { AppEnv } from './http/env'
import { onError } from './http/errors'
import { authRoutes } from './routes/admin/auth'
import { collectionRoutes } from './routes/admin/collections'
import { contentRoutes } from './routes/admin/content'
import { mcpRoutes } from './routes/admin/mcp'
import { mediaRoutes } from './routes/admin/media'
import { pageRoutes } from './routes/admin/pages'
import { readApiRoutes } from './routes/admin/read-api'
import { uploadRoutes } from './routes/admin/uploads'
import { userRoutes } from './routes/admin/users'
import { moduleDispatcher } from './routes/modules'
import type { Runtime } from './runtime'

/**
 * Builds the HTTP app for this process's role.
 *
 * admin role  — /api/* for editors (session cookie), /api/public/* read API (read token, site build and
 *               /preview server), /api/mcp (mcp token), /api/modules/<module>/* (session/token auth), /uploads,
 *               and the admin SPA.
 * public role — /api/visitor/<module>/*: module routes with `auth: 'public'` (visitor traffic),
 *               CORS for the site origin only.
 * all         — both, for development and small sites.
 */
export function createApp(runtime: Runtime): Hono<AppEnv> {
  const { config } = runtime
  const app = new Hono<AppEnv>()

  app.use(requestId())
  app.use(logger())
  app.use(secureHeaders())
  app.use(async (c, next) => {
    c.set('runtime', runtime)
    await next()
  })
  app.onError(onError)
  app.notFound(c => c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404))

  /** Liveness probe for Docker/Coolify. Does not touch the database. */
  app.get('/health', c => c.json({ ok: true, role: config.SHADE_API_ROLE }))

  const api = new Hono<AppEnv>()
  // Ordinary JSON requests are small; media uploads set their own, larger limit.
  api.use('*', async (c, next) => c.req.method === 'POST' && c.req.path === '/api/media'
    ? next()
    : bodyLimit({ maxSize: config.BODY_LIMIT_BYTES })(c, next))

  if (config.servePublic) {
    // Visitor-facing module routes (`auth: 'public'`): forms, checkout, webhooks. Browsers on the site call
    // them cross-origin; credentials are never sent. A separate prefix lets the proxy route them to the
    // public role without touching editors' module routes.
    api.use('/visitor/*', cors({ origin: config.siteOrigin, allowMethods: ['GET', 'POST'], maxAge: 600 }))
    api.all('/visitor/:name/*', moduleDispatcher(['public'], '/api/visitor'))
  }

  if (config.serveAdmin) {
    api.use('*', withSession({ except: ['/api/public', '/api/mcp', '/api/modules', '/api/visitor'] }))
    api.use('/public/*', withToken('read'))
    api.use('/mcp', withToken('mcp'))

    api.route('/', authRoutes)
    api.route('/', userRoutes)
    api.route('/', contentRoutes)
    api.route('/pages', pageRoutes)
    api.route('/media', mediaRoutes)
    api.route('/collections', collectionRoutes)
    api.route('/public', readApiRoutes)
    api.route('/mcp', mcpRoutes)
    // Editors' and token-authenticated module routes (`auth: 'session' | 'token'`).
    api.all('/modules/:name/*', moduleDispatcher(['session', 'token'], '/api/modules'))
  }

  app.route('/api', api)

  if (config.serveAdmin) {
    app.route('/uploads', uploadRoutes(config))
    if (config.ADMIN_DIST) {
      // The admin SPA: static files, then index.html for client-side routes. API and upload paths
      // never fall through to the SPA (unknown ones get the JSON 404 above).
      const spa = new Hono<AppEnv>()
      spa.use('/*', serveStatic({ root: config.ADMIN_DIST }))
      spa.get('*', serveStatic({ root: config.ADMIN_DIST, path: 'index.html' }))
      app.use('*', async (c, next) => {
        if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/uploads/')) return next()
        return spa.fetch(c.req.raw, c.env)
      })
    }
  }

  return app
}
