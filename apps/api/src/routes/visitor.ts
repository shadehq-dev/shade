import { AnalyticsHit, FormSubmitInput } from '@shadecms/shade/schema'
import { frontendOrigins } from '@shadecms/shade/core'
import type { Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import type { Config } from '../config'
import * as analytics from '../http/controllers/analytics'
import * as forms from '../http/controllers/forms'
import * as payments from '../http/controllers/payments'
import { pluginDispatcher } from '../http/controllers/plugins'
import * as privacy from '../http/controllers/privacy'
import * as visitors from '../http/controllers/visitors'
import type { AppEnv } from '../http/env'
import { defaultBodyLimit } from '../http/middleware/body-limit'
import { rateLimit } from '../http/middleware/protection'
import { doc, routes, type DescribedRoute, type RouteGroup } from '../http/router'

/**
 * Visitor-facing routes (public role), under their own prefix so a proxy can send them to the public role by path.
 * Browsers on the site call them cross-origin: CORS allows the site's origin only. Visitor accounts send their
 * session cookie (CORS with credentials); every other visitor route works without credentials. Each route has its
 * own rate limit.
 *
 * Served at `/api/v1/visitor` (described in the OpenAPI document, decision 0039) and at `/api/visitor`, kept for
 * sites built before. Visitor sign-in (Better Auth's endpoints) stays at `/api/visitor/auth` only: its paths are
 * Better Auth's protocol, not SHADE's API.
 */
export function visitorRoutes(app: Hono<AppEnv>, config: Config, document?: DescribedRoute[]): void {
  // The site's own origin, and those of the other frontends (decision 0041), read again at most every 10 seconds.
  let known: { origins: Set<string>, at: number } = { origins: new Set(), at: 0 }
  const origin = async (requested: string, c: Context<AppEnv>): Promise<string | null> => {
    if (requested === config.siteOrigin) return requested
    if (Date.now() - known.at > 10_000) {
      known = { origins: new Set(await frontendOrigins(c.var.runtime.db).catch(() => [])), at: Date.now() }
    }
    return known.origins.has(requested) ? requested : null
  }
  const visitor = cors({ origin, allowMethods: ['GET', 'POST'], maxAge: 600 })
  const account = cors({ origin, allowMethods: ['GET', 'POST'], allowHeaders: ['content-type'], credentials: true, maxAge: 600 })

  // CORS also answers the browser's preflight (OPTIONS), which matches no route, so it is mounted on the prefixes.
  for (const prefix of ['/api/v1/visitor', '/api/visitor']) {
    app.use(`${prefix}/*`, (c, next) =>
      (c.req.path.startsWith(`${prefix}/auth/`) || c.req.path.startsWith(`${prefix}/account/`) ? account : visitor)(c, next))
  }

  const middleware = [defaultBodyLimit(config)]
  define(routes(app, { prefix: '/api/v1/visitor', middleware, ...(document ? { document: { routes: document, tag: 'Visitor', auth: 'none' } } : {}) }), '/api/v1/visitor')
  define(
    routes(app, { prefix: '/api/visitor', middleware })
      // Visitor accounts (decision 0016): Better Auth's endpoints, limited per action inside. Before the plugins' routes.
      .on(['GET', 'POST'], '/auth/*', visitors.auth),
    '/api/visitor'
  )
}

function define(group: RouteGroup, prefix: '/api/v1/visitor' | '/api/visitor'): void {
  group
    // The form builder's forms (decision 0012): five submissions per visitor per ten minutes.
    .post('/forms/:id/submit', doc({ summary: 'Sends a form', body: FormSubmitInput }), rateLimit({ limit: 5, windowMs: 10 * 60_000, key: 'ip', name: 'forms.submit' }), forms.submit)
    // Page views (decision 0012).
    .post('/analytics/hit', doc({
      summary: 'Counts a page view (cookieless)',
      description: 'Sent with sendBeacon as text, so no CORS preflight. Always 204; a malformed body is ignored.',
      body: AnalyticsHit,
      bodyType: 'text/plain'
    }), rateLimit({ limit: 120, windowMs: 60_000, key: 'ip', name: 'analytics.hit' }), analytics.hit)
    // The script other sites include to count their page views (decision 0041).
    .get('/analytics/script.js', doc({ summary: 'The page-view script for other sites: <script defer src="…/script.js" data-site="<key>">' }), analytics.script)
    // A signed-in visitor's own data (GDPR articles 15 and 20).
    .get('/account/data', doc({ summary: 'A signed-in visitor\'s own data, as JSON', auth: 'visitorSession' }), rateLimit({ limit: 10, windowMs: 60 * 60_000, key: 'ip', name: 'visitor.data' }), privacy.ownData)
    // The payment provider's webhook: 300 a minute per IP, far above what a shop needs, so nobody can make the API
    // call Mollie endlessly.
    .post('/payments/webhook', doc({ summary: 'The payment provider\'s webhook; it only names a payment, which is fetched again', bodyType: 'application/x-www-form-urlencoded' }), rateLimit({ limit: 300, windowMs: 60_000, key: 'ip', name: 'payments.webhook' }), payments.webhook)
    // The plugins' visitor routes (`auth: 'public'`); described by the plugins, not here.
    .on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/:name/*', pluginDispatcher(['public'], prefix))
}
