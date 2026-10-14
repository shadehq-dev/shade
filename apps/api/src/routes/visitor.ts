import type { Hono } from 'hono'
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
import { routes } from '../http/router'

/**
 * Visitor-facing routes (public role), under their own prefix so a proxy can send them to the public role by path.
 * Browsers on the site call them cross-origin: CORS allows the site's origin only. Visitor accounts send their
 * session cookie (CORS with credentials); every other visitor route works without credentials. Each route has its
 * own rate limit.
 */
export function visitorRoutes(app: Hono<AppEnv>, config: Config): void {
  const visitor = cors({ origin: config.siteOrigin, allowMethods: ['GET', 'POST'], maxAge: 600 })
  const account = cors({ origin: config.siteOrigin, allowMethods: ['GET', 'POST'], allowHeaders: ['content-type'], credentials: true, maxAge: 600 })

  // CORS also answers the browser's preflight (OPTIONS), which matches no route, so it is mounted on the prefix.
  app.use('/api/visitor/*', (c, next) =>
    (c.req.path.startsWith('/api/visitor/auth/') || c.req.path.startsWith('/api/visitor/account/') ? account : visitor)(c, next))

  routes(app, { prefix: '/api/visitor', middleware: [defaultBodyLimit(config)] })
    // The form builder's forms (decision 0012): five submissions per visitor per ten minutes.
    .post('/forms/:id/submit', rateLimit({ limit: 5, windowMs: 10 * 60_000, key: 'ip', name: 'forms.submit' }), forms.submit)
    // Page views (decision 0012).
    .post('/analytics/hit', rateLimit({ limit: 120, windowMs: 60_000, key: 'ip', name: 'analytics.hit' }), analytics.hit)
    // Visitor accounts (decision 0016): Better Auth's endpoints, limited per action inside.
    .on(['GET', 'POST'], '/auth/*', visitors.auth)
    // A signed-in visitor's own data (GDPR articles 15 and 20).
    .get('/account/data', rateLimit({ limit: 10, windowMs: 60 * 60_000, key: 'ip', name: 'visitor.data' }), privacy.ownData)
    // The payment provider's webhook: 300 a minute per IP, far above what a shop needs, so nobody can make the API
    // call Mollie endlessly.
    .post('/payments/webhook', rateLimit({ limit: 300, windowMs: 60_000, key: 'ip', name: 'payments.webhook' }), payments.webhook)
    // The plugins' visitor routes (`auth: 'public'`).
    .on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/:name/*', pluginDispatcher(['public'], '/api/visitor'))
}
