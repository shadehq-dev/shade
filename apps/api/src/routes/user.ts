import { ConfirmUserAddressInput, ConsentReceiptInput, FormSubmitInput, LinkInput, RedeemLinkInput, SiteErrorInput, UserNewPasswordInput, UserPasswordInput, UserPasswordResetInput, UserSessionView, UserSignInInput, UserSignUpInput } from '@shadestack/core/schema'
import { LIMITS } from '../http/limits.ts'
import { matchPluginRoute, RESERVED_NAMES, routeAuthKind } from '@shadestack/core/plugins'
import type { Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import type { Config } from '../config.ts'
import * as errors from '../http/controllers/errors.ts'
import * as email from '../http/controllers/email.ts'
import * as forms from '../http/controllers/forms.ts'
import * as links from '../http/controllers/links.ts'
import * as payments from '../http/controllers/payments.ts'
import { pluginDispatcher } from '../http/controllers/plugins.ts'
import * as consent from '../http/controllers/consent.ts'
import * as privacy from '../http/controllers/privacy.ts'
import { isUpgrade, socketUpgrade } from '../http/controllers/sockets.ts'
import * as users from '../http/controllers/users.ts'
import type { AppEnv } from '../http/env.ts'
import { defaultBodyLimit } from '../http/middleware/body-limit.ts'
import { featureOn } from '../http/middleware/features.ts'
import { originGuard, siteRule } from '../http/middleware/origin.ts'
import { refuseVisitors } from '../http/middleware/maintenance.ts'
import { countRequests } from '../http/middleware/usage.ts'
import { rateLimit } from '../http/middleware/protection.ts'
import { doc, routes, type DescribedRoute } from '../http/router.ts'

/** The user API's one prefix (decision 0004; the unversioned `/api/visitor` went in cleanup step 7); the proxy sends it to the public role (deploy/routes.ts). */
export const USER_API_PREFIX = '/api/v1/user'

/** The first segments of the routes of a user's account (decision 0006): their cookies go to the Site URL's origin only. */
const ACCOUNT_SEGMENTS = new Set(['session', 'sign-in', 'sign-up', 'sign-out', 'password-reset', 'account'])

/**
 * Visitor-facing routes (public role), under their own prefix so a proxy can send them to the public role by path.
 * Browsers on the site call them cross-origin: CORS allows the site's origin only. User accounts and the plugins'
 * user routes (`auth: 'user'`, decision 0011) send the session cookie (CORS with credentials, for the Site URL's
 * origin only: never another frontend's, decision 0006 point 3). The plugins' public routes take credentialed calls from the site's origin
 * too, since a page's route call sends the cookie whatever the route (decision 0014) and a public route never reads
 * it; other frontends call them without (decision 0011 point 8). Every other route here works without credentials. Each route has its
 * own rate limit.
 *
 * Served at `/api/v1/user` (described in the OpenAPI document, decision 0004), users' sign-in too: SHADE's own routes on
 * a fixed list (`ACCOUNT_SEGMENTS`), whatever signs users in behind them (decision 0006).
 */
export function userRoutes(app: Hono<AppEnv>, config: Config, document?: DescribedRoute[]): void {
  // The site's own origin, and those of the other frontends (decision 0017), kept by the runtime until a container
  // announces a change (the `site` message) or the 60-second safety re-read.
  const origin = async (requested: string, c: Context<AppEnv>): Promise<string | null> => {
    if (requested === await c.var.runtime.siteOrigin().catch(() => null)) return requested
    return (await c.var.runtime.frontendOrigins().catch((): string[] => [])).includes(requested) ? requested : null
  }
  const siteOnly = async (requested: string, c: Context<AppEnv>): Promise<string | null> =>
    requested === await c.var.runtime.siteOrigin().catch(() => null) ? requested : null
  const visitor = cors({ origin, allowMethods: ['GET', 'POST'], maxAge: 600 })
  // User accounts are the site's (decision 0006 point 3): their cookies go to the Site URL's origin only.
  const account = cors({ origin: siteOnly, allowMethods: ['GET', 'POST'], allowHeaders: ['content-type'], credentials: true, maxAge: 600 })
  // A plugin's user routes, and its public routes from the site's own origin: with credentials, every method.
  const pluginRoutes = cors({ origin: siteOnly, allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowHeaders: ['content-type', 'idempotency-key'], credentials: true, maxAge: 600 })

  /**
   * Whose a plugin's route is (`user` or `public`), else null; for a preflight, the route the browser asks to call.
   * Plugins that could not be read get no credentials (the dispatcher reports the error).
   */
  const pluginRouteKind = async (c: Context<AppEnv>): Promise<'user' | 'public' | null> => {
    const [name, ...rest] = c.req.path.slice(USER_API_PREFIX.length + 1).split('/')
    // Core's own segments (sign-in, account, forms, errors, payments …) are reserved names no plugin can take.
    if (!name || RESERVED_NAMES.has(name)) return null
    const method = c.req.method === 'OPTIONS' ? (c.req.header('access-control-request-method') ?? '') : c.req.method
    const loaded = await c.var.runtime.plugins().catch(() => null)
    const match = loaded ? matchPluginRoute(loaded.routes, method, name, `/${rest.join('/')}`) : null
    const kind = match ? routeAuthKind(match.route) : null
    return kind === 'user' || kind === 'public' ? kind : null
  }

  // CORS also answers the browser's preflight (OPTIONS), which matches no route, so it is mounted on the prefix.
  // Typed as a context on any path: Hono's own type for it leaves the request's input as `any`.
  app.use(`${USER_API_PREFIX}/*`, async (c: Context<AppEnv, string>, next) => {
    if (ACCOUNT_SEGMENTS.has(c.req.path.slice(USER_API_PREFIX.length + 1).split('/')[0] ?? '')) return account(c, next)
    const kind = await pluginRouteKind(c)
    if (kind === 'user') return pluginRoutes(c, next)
    // A public route: with credentials for the site's own origin, without for the other frontends.
    if (kind === 'public' && await siteOnly(c.req.header('origin') ?? '', c)) return pluginRoutes(c, next)
    return visitor(c, next)
  })

  const calls = pluginDispatcher(['public', 'user'], USER_API_PREFIX)
  // In maintenance every route here answers 503 (decision 0002 point 16), after CORS so the page can read why.
  routes(app, { prefix: USER_API_PREFIX, middleware: [countRequests(), refuseVisitors(), defaultBodyLimit(config)], ...(document ? { document: { routes: document, tag: 'User', auth: 'none' } } : {}) })
    // User accounts (decision 0006): the site's own pages only (`siteRule`), limited per action inside (users.ts).
    .get('/session', doc({ summary: 'Who is signed in: a confirmed account\'s name and address, or null', answer: UserSessionView, auth: 'userSession' }), originGuard(siteRule), users.session)
    .post('/sign-in', doc({ summary: 'Signs a user in with their address and password, and sets the session cookie', body: UserSignInInput, answer: UserSessionView }), originGuard(siteRule), users.signIn)
    .post('/sign-up', doc({ summary: 'Signs a user up and sends the confirmation email; the same answer whether the address has an account or not', body: UserSignUpInput }), originGuard(siteRule), users.signUp)
    .post('/sign-out', doc({ summary: 'Ends the user\'s session', auth: 'userSession' }), originGuard(siteRule), users.signOutOwn)
    .post('/password-reset', doc({ summary: 'Sends a link to choose a password; the same answer whether the address has an account or not', body: UserPasswordResetInput }), originGuard(siteRule), users.passwordReset)
    .post('/password-reset/confirm', doc({ summary: 'Chooses a new password with the token from the reset email; confirms the address and ends every session', body: UserNewPasswordInput }), originGuard(siteRule), users.confirmPasswordReset)
    .post('/account/delete', doc({ summary: 'Deletes the signed-in user\'s own account, with the password', body: UserPasswordInput, auth: 'userSession' }), originGuard(siteRule), users.deleteOwn)
    // The form builder's forms (decision 0010): five submissions per visitor per ten minutes.
    .post('/forms/:id/submit', doc({ summary: 'Sends a form', body: FormSubmitInput }), featureOn('forms'), rateLimit(LIMITS.formSubmit), forms.submit)
    // Bounces and complaints from Brevo (decision 0010 point 29): the token in the address, its own limit, only a hint.
    .post('/email/events/:token', doc({ summary: 'Brevo\'s webhook for bounces and complaints; a hint SHADE confirms with Brevo', bodyType: 'application/json' }), rateLimit(LIMITS.emailEvents), email.webhook)
    // Browser errors from the site's own pages (decision 0019): the site's origin only, 16 KB, 30 per IP per ten minutes.
    .post('/errors', doc({ summary: 'Reports a browser error from the site (no body, cookie or address is kept)', body: SiteErrorInput }), errors.siteOrigin, errors.reportLimit, rateLimit(LIMITS.siteErrors), errors.report)
    // Confirming an address with the link's token and the account's password (decision 0006): 10 per IP a minute.
    .post('/account/confirm', doc({ summary: 'Confirms a user\'s address with the token from the email and the account\'s password, and signs in', body: ConfirmUserAddressInput }), rateLimit(LIMITS.userConfirm), users.confirm)
    // A user's own data (GDPR articles 15 and 20): never read from another site (`siteRule`).
    // A consent choice's receipt (decision 0018 point 6): the site's origin with credentials, so a signed-in user's is theirs.
    .post('/account/consent-receipt', doc({ summary: 'Keeps a consent choice as a receipt (a random id, the categories and whether each was allowed; no address or browser)', body: ConsentReceiptInput }), rateLimit(LIMITS.consentReceipt), consent.receipt)
    .get('/account/data', doc({ summary: 'A user\'s own data, as JSON', auth: 'userSession' }), originGuard(siteRule), rateLimit(LIMITS.userData), privacy.ownData)
    // Signed links (decision 0055 point 7.8): SHADE's page (GET shows, its form POSTs), and the same as data for a
    // frontend's own page (peek, redeem). The token is the permission; each has its rate limit per IP.
    .get('/links', doc({ summary: 'The page SHADE shows for a signed link: what it is for, with a button while it works (text/html)' }), rateLimit(LIMITS.linkView), links.show)
    .post('/links', doc({ summary: 'Uses a signed link from the page SHADE shows (its form), and shows the outcome (text/html)', bodyType: 'application/x-www-form-urlencoded' }), rateLimit(LIMITS.linkUse), links.submit)
    .post('/links/peek', doc({ summary: 'What a signed link shows, without using it, for a page of a frontend', body: LinkInput }), rateLimit(LIMITS.linkView), links.peek)
    .post('/links/redeem', doc({ summary: 'Uses a signed link from a page of a frontend, with the option chosen, and answers what it shows then', body: RedeemLinkInput }), rateLimit(LIMITS.linkUse), links.redeem)
    // The payment provider's webhook: 300 a minute per IP, far above what a shop needs, so nobody can make the API
    // call Mollie endlessly.
    .post('/payments/webhook', doc({ summary: 'The payment provider\'s webhook; it only names a payment, which is fetched again', bodyType: 'application/x-www-form-urlencoded' }), featureOn('payments'), rateLimit(LIMITS.paymentsWebhook), payments.webhook)
    // The plugins' public and user routes (`auth: 'public'` and `'user'`); described from the plugins (http/openapi.ts).
    // A WebSocket upgrade (http/sockets.ts, decision 0011 point 21) is checked as a call and answers whether to admit it.
    .on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/:name/*', (c: Context<AppEnv>) => isUpgrade(c.req.raw) ? socketUpgrade(c, USER_API_PREFIX) : calls(c))
}
