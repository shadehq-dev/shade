import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { requestMeta, withSession, withToken } from './http/auth'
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
import { pluginDispatcher } from './routes/plugins'
import { pluginCatalogRoutes } from './routes/admin/plugin-catalog'
import { redirectRoutes } from './routes/admin/redirects'
import { emailRoutes } from './routes/admin/email'
import { paymentRoutes } from './routes/admin/payments'
import { exportOwnPersonalData, handlePaymentWebhook, isVisitorAccountsOn, recordHit, submitForm, VISITOR_AUTH_PATH } from '@shadecms/shade/core'
import { AnalyticsHit, FormSubmitInput } from '@shadecms/shade/schema'
import { analyticsRoutes } from './routes/admin/analytics'
import { retentionRoutes } from './routes/admin/retention'
import { privacyRoutes } from './routes/admin/privacy'
import { formRoutes } from './routes/admin/forms'
import { applyRateLimit, rateLimit } from './http/protection'
import { sameOrigin } from './http/origin'
import { body } from './http/input'
import { visitorRoutes } from './routes/admin/visitors'
import { baseContext } from './http/context'
import type { Runtime } from './runtime'

/**
 * Builds the HTTP app for this process's role. Mounted inside the Nuxt server (server/routes), which serves the
 * admin screens itself.
 *
 * admin role  — /api/* for editors (session cookie), /api/public/* read API (read token, site build and
 *               /preview server), /api/mcp (mcp token), /api/plugins/<module>/* (session/token auth) and /uploads.
 * public role — /api/visitor/<module>/*: module routes with `auth: 'public'` (visitor traffic),
 *               CORS for the site origin only.
 * all         — both, for development and small sites.
 */
export function createApp(runtime: Runtime): Hono<AppEnv> {
  const { config } = runtime
  const app = new Hono<AppEnv>()

  app.use(requestId())
  app.use(logger())
  // Media may be loaded by the site's /preview, which runs on the site's origin; everything else is same-origin.
  // API answers are data, so their policy loads nothing (uploads set their own). The admin screens' policy is
  // set where Nuxt renders them (server/plugins/security-headers.ts).
  const secure = secureHeaders({ contentSecurityPolicy: { defaultSrc: ['\'none\''], frameAncestors: ['\'none\''] } })
  const secureMedia = secureHeaders({ crossOriginResourcePolicy: 'cross-origin' })
  app.use((c, next) => (c.req.path.startsWith('/uploads/') ? secureMedia : secure)(c, next))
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
    // Visitor accounts send their session cookie; every other visitor route works without credentials.
    const visitorCors = cors({ origin: config.siteOrigin, allowMethods: ['GET', 'POST'], maxAge: 600 })
    const accountCors = cors({ origin: config.siteOrigin, allowMethods: ['GET', 'POST'], allowHeaders: ['content-type'], credentials: true, maxAge: 600 })
    // The visitor's own routes send their cookie (sign-in, their data); the others need none.
    api.use('/visitor/*', (c, next) => (c.req.path.startsWith(`${VISITOR_AUTH_PATH}/`) || c.req.path.startsWith('/api/visitor/account/') ? accountCors : visitorCors)(c, next))
    // The form builder's forms (decision 0012): five submissions per visitor per ten minutes.
    api.post('/visitor/forms/:id/submit', rateLimit({ limit: 5, windowMs: 10 * 60_000, key: 'ip', name: 'forms.submit' }), async c =>
      c.json(await submitForm(baseContext(runtime, 'api'), c.req.param('id'), await body(c, FormSubmitInput), { ip: requestMeta(c).ip })))
    // Page views (decision 0012). Sent with sendBeacon as text, so no CORS preflight. Answers 204 whatever the body
    // (a malformed one is ignored, not an error); 429 only when rate-limited.
    api.post('/visitor/analytics/hit', rateLimit({ limit: 120, windowMs: 60_000, key: 'ip', name: 'analytics.hit' }), async (c) => {
      let body: unknown = null
      try {
        body = JSON.parse(await c.req.text())
      } catch {
        // Not JSON: nothing to count.
      }
      const parsed = AnalyticsHit.safeParse(body)
      if (parsed.success) await recordHit(baseContext(runtime, 'api'), parsed.data, { ip: requestMeta(c).ip, userAgent: requestMeta(c).userAgent })
      return c.body(null, 204)
    })
    // Visitor accounts (decision 0016): Better Auth's own endpoints, while an admin has switched them on. Rate-limited
    // here, in Postgres for every process: each action (sign-in, sign-up, reset …) 10 times a minute per IP, reading
    // the session 120 times.
    api.on(['GET', 'POST'], '/visitor/auth/*', async (c) => {
      if (!await isVisitorAccountsOn(runtime.db)) return c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404)
      const segment = c.req.path.slice(`${VISITOR_AUTH_PATH}/`.length).split('/')[0] ?? ''
      const action = /^[a-z-]{1,40}$/.test(segment) ? segment : 'other'
      const limited = await applyRateLimit(c, c.req.method === 'GET'
        ? { limit: 120, windowMs: 60_000, key: 'ip', name: 'visitor.auth.read' }
        : { limit: 10, windowMs: 60_000, key: 'ip', name: `visitor.auth.${action}`, audit: 'api' })
      if (limited) return limited
      return runtime.visitorAuth.handler(c.req.raw)
    })
    // A signed-in visitor's own data, to download from the account page (GDPR articles 15 and 20).
    api.get('/visitor/account/data', rateLimit({ limit: 10, windowMs: 60 * 60_000, key: 'ip', name: 'visitor.data' }), async (c) => {
      if (!await isVisitorAccountsOn(runtime.db)) return c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404)
      const session = await runtime.visitorAuth.api.getSession({ headers: c.req.raw.headers })
      const data = await exportOwnPersonalData(baseContext(runtime, 'api'), session?.user ?? null)
      c.header('cache-control', 'no-store')
      return c.json(data)
    })
    // The payment provider's webhook (decision 0006): it only names a payment, which is then re-fetched. Mollie does
    // not sign it; the re-fetch is the check. Limited per IP so nobody can make the API call Mollie endlessly: 300 a
    // minute is far above what a shop's payments need.
    api.post('/visitor/payments/webhook', rateLimit({ limit: 300, windowMs: 60_000, key: 'ip', name: 'payments.webhook' }), async (c) => {
      await handlePaymentWebhook(baseContext(runtime, 'api'), { rawBody: await c.req.text(), headers: Object.fromEntries(c.req.raw.headers) })
      return c.text('OK')
    })
    api.all('/visitor/:name/*', pluginDispatcher(['public'], '/api/visitor'))
  }

  if (config.serveAdmin) {
    // Changes from another site are refused before anything else (CSRF, login CSRF); token and visitor routes have
    // their own rules.
    api.use('*', sameOrigin({ origin: config.PUBLIC_URL, except: ['/api/public', '/api/mcp', '/api/visitor'] }))
    api.use('*', withSession({ except: ['/api/public', '/api/mcp', '/api/plugins', '/api/visitor'] }))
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
    api.route('/plugin-catalog', pluginCatalogRoutes)
    api.route('/redirects', redirectRoutes)
    api.route('/email', emailRoutes)
    api.route('/payments', paymentRoutes)
    api.route('/visitors', visitorRoutes)
    api.route('/forms', formRoutes)
    api.route('/analytics', analyticsRoutes)
    api.route('/retention', retentionRoutes)
    api.route('/privacy', privacyRoutes)
    // Editors' and token-authenticated module routes (`auth: 'session' | 'token'`).
    api.all('/plugins/:name/*', pluginDispatcher(['session', 'token'], '/api/plugins'))
  }

  app.route('/api', api)

  if (config.serveAdmin) app.route('/uploads', uploadRoutes(config))

  return app
}
