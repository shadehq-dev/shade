import { ConfirmVisitorAddressInput, FormSubmitInput, SiteErrorInput } from '@shadestack/core/schema'
import { frontendOrigins } from '@shadestack/core/services'
import { matchPluginRoute, routeAuthKind } from '@shadestack/core/plugins'
import type { Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import type { Config } from '../config'
import * as errors from '../http/controllers/errors'
import * as forms from '../http/controllers/forms'
import * as payments from '../http/controllers/payments'
import { pluginDispatcher } from '../http/controllers/plugins'
import * as privacy from '../http/controllers/privacy'
import * as visitors from '../http/controllers/visitors'
import type { AppEnv } from '../http/env'
import { defaultBodyLimit } from '../http/middleware/body-limit'
import { rateLimit } from '../http/middleware/protection'
import { doc, routes, type DescribedRoute } from '../http/router'

/** The one visitor prefix (decision 0039; the unversioned `/api/visitor` went in cleanup step 7). */
const PREFIX = '/api/v1/visitor'

/**
 * Visitor-facing routes (public role), under their own prefix so a proxy can send them to the public role by path.
 * Browsers on the site call them cross-origin: CORS allows the site's origin only. Visitor accounts and the plugins'
 * visitor routes (`auth: 'visitor'`, decision 0053) send the session cookie (CORS with credentials, the plugins'
 * routes for the site's own origin only); every other visitor route works without credentials. Each route has its
 * own rate limit.
 *
 * Served at `/api/v1/visitor` (described in the OpenAPI document, decision 0039). Visitor sign-in (Better Auth's
 * endpoints) is at `/api/v1/visitor/auth`, left out of the document: its paths are Better Auth's protocol, not SHADE's API.
 */
export function visitorRoutes(app: Hono<AppEnv>, config: Config, document?: DescribedRoute[]): void {
  // The site's own origin, and those of the other frontends (decision 0041), read again at most every 10 seconds.
  let known: { origins: Set<string>, at: number } = { origins: new Set(), at: 0 }
  const origin = async (requested: string, c: Context<AppEnv>): Promise<string | null> => {
    if (requested === await c.var.runtime.siteOrigin().catch(() => null)) return requested
    if (Date.now() - known.at > 10_000) {
      known = { origins: new Set(await frontendOrigins(c.var.runtime.db).catch(() => [])), at: Date.now() }
    }
    return known.origins.has(requested) ? requested : null
  }
  const siteOnly = async (requested: string, c: Context<AppEnv>): Promise<string | null> =>
    requested === await c.var.runtime.siteOrigin().catch(() => null) ? requested : null
  const visitor = cors({ origin, allowMethods: ['GET', 'POST'], maxAge: 600 })
  const account = cors({ origin, allowMethods: ['GET', 'POST'], allowHeaders: ['content-type'], credentials: true, maxAge: 600 })
  const pluginVisitor = cors({ origin: siteOnly, allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowHeaders: ['content-type', 'idempotency-key'], credentials: true, maxAge: 600 })

  /**
   * True for a plugin's visitor route; for a preflight, the route the browser asks to call. Plugins that could not be
   * read get no credentials (the dispatcher reports the error).
   */
  const isPluginVisitorRoute = async (c: Context<AppEnv>): Promise<boolean> => {
    const [name, ...rest] = c.req.path.slice(PREFIX.length + 1).split('/')
    if (!name || CORE_SEGMENTS.has(name)) return false
    const method = c.req.method === 'OPTIONS' ? (c.req.header('access-control-request-method') ?? '') : c.req.method
    const loaded = await c.var.runtime.plugins().catch(() => null)
    const match = loaded ? matchPluginRoute(loaded.routes, method, name, `/${rest.join('/')}`) : null
    return !!match && routeAuthKind(match.route) === 'visitor'
  }

  // CORS also answers the browser's preflight (OPTIONS), which matches no route, so it is mounted on the prefix.
  app.use(`${PREFIX}/*`, async (c, next) => {
    if (c.req.path.startsWith(`${PREFIX}/auth/`) || c.req.path.startsWith(`${PREFIX}/account/`)) return account(c, next)
    return (await isPluginVisitorRoute(c) ? pluginVisitor : visitor)(c, next)
  })

  routes(app, { prefix: PREFIX, middleware: [defaultBodyLimit(config)], ...(document ? { document: { routes: document, tag: 'Visitor', auth: 'none' } } : {}) })
    // Visitor accounts (decision 0016): Better Auth's endpoints, limited per action inside. Before the plugins' routes.
    .on(['GET', 'POST'], '/auth/*', visitors.auth)
    // The form builder's forms (decision 0012): five submissions per visitor per ten minutes.
    .post('/forms/:id/submit', doc({ summary: 'Sends a form', body: FormSubmitInput }), rateLimit({ limit: 5, windowMs: 10 * 60_000, key: 'ip', name: 'forms.submit' }), forms.submit)
    // Browser errors from the site's own pages (decision 0054): the site's origin only, 16 KB, 30 per IP per ten minutes.
    .post('/errors', doc({ summary: 'Reports a browser error from the site (no body, cookie or address is kept)', body: SiteErrorInput }), errors.siteOrigin, errors.reportLimit, rateLimit({ limit: 30, windowMs: 10 * 60_000, key: 'ip', name: 'errors.report' }), errors.report)
    // Confirming an address with the link's token and the account's password (decision 0069): 10 per IP a minute.
    .post('/account/confirm', doc({ summary: 'Confirms a visitor\'s address with the token from the email and the account\'s password, and signs in', body: ConfirmVisitorAddressInput }), rateLimit({ limit: 10, windowMs: 60_000, key: 'ip', name: 'visitor.account.confirm', audit: 'api' }), visitors.confirm)
    // A signed-in visitor's own data (GDPR articles 15 and 20).
    .get('/account/data', doc({ summary: 'A signed-in visitor\'s own data, as JSON', auth: 'visitorSession' }), rateLimit({ limit: 10, windowMs: 60 * 60_000, key: 'ip', name: 'visitor.data' }), privacy.ownData)
    // The payment provider's webhook: 300 a minute per IP, far above what a shop needs, so nobody can make the API
    // call Mollie endlessly.
    .post('/payments/webhook', doc({ summary: 'The payment provider\'s webhook; it only names a payment, which is fetched again', bodyType: 'application/x-www-form-urlencoded' }), rateLimit({ limit: 300, windowMs: 60_000, key: 'ip', name: 'payments.webhook' }), payments.webhook)
    // The plugins' visitor routes (`auth: 'public'` and `'visitor'`); described from the plugins (http/openapi.ts).
    .on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/:name/*', pluginDispatcher(['public', 'visitor'], PREFIX))
}

/** The first path segments of core's own visitor routes; plugins cannot take them (`RESERVED_NAMES`). */
const CORE_SEGMENTS = new Set(['auth', 'account', 'forms', 'payments'])
