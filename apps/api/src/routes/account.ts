import { ChangeMembershipInput, ChangeOrganisationRoleInput, OrganisationRoles, CreateOrganisationInput, InviteToOrganisationInput, MyOrganisation, MyOrganisationView, OrganisationKept, RenameOrganisationInput, ConfirmAccountAddressInput, ConsentReceiptInput, LinkInput, RedeemLinkInput, SiteErrorInput, AccountNewPasswordInput, AccountPasswordInput, AccountPasswordResetInput, AccountSessionView, AccountSignInInput, AccountSignUpInput } from '@shadestack/core/schema'
import { LIMITS } from '../http/limits.ts'
import { matchModuleRoute, reservedNames, routeAuthKind } from '@shadestack/core/installed'
import type { Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import type { Config } from '../config.ts'
import * as errors from '../http/controllers/errors.ts'
import * as email from '../http/controllers/email.ts'
import * as links from '../http/controllers/links.ts'
import { moduleDispatcher } from '../http/controllers/modules.ts'
import * as consent from '../http/controllers/consent.ts'
import * as privacy from '../http/controllers/privacy.ts'
import { isUpgrade, socketUpgrade } from '../http/controllers/sockets.ts'
import * as accounts from '../http/controllers/accounts.ts'
import * as organisations from '../http/controllers/organisations.ts'
import type { AppEnv } from '../http/env.ts'
import { defaultBodyLimit } from '../http/middleware/body-limit.ts'
import { originGuard, siteRule } from '../http/middleware/origin.ts'
import { refuseVisitors } from '../http/middleware/maintenance.ts'
import { countRequests } from '../http/middleware/usage.ts'
import { rateLimit } from '../http/middleware/protection.ts'
import { doc, routes, type DescribedRoute } from '../http/router.ts'
import { moduleOn } from '../http/middleware/modules.ts'

/** The account API's one prefix (decision 0003; the unversioned `/api/visitor` went in cleanup step 7); the proxy sends it to the public role (deploy/routes.ts). */
export const ACCOUNT_API_PREFIX = '/api/v1/account'

/** The first segments of the routes of an account's account (decision 0009): their cookies go to the Site URL's origin only. */
const ACCOUNT_SEGMENTS = new Set(['session', 'sign-in', 'sign-up', 'sign-out', 'password-reset', 'delete', 'confirm', 'data', 'consent-receipt'])

/**
 * Visitor-facing routes (public role), under their own prefix so a proxy can send them to the public role by path.
 * Browsers on the site call them cross-origin: CORS allows the site's origin only. Accounts and the modules'
 * account routes (`auth: 'account'`, decision 0009) send the session cookie (CORS with credentials, for the Site URL's
 * origin only: never another frontend's, decision 0009 point 3). The modules' public routes take credentialed calls from the site's origin
 * too, since a page's route call sends the cookie whatever the route (decision 0015) and a public route never reads
 * it; other frontends call them without (decision 0009 point 18). Every other route here works without credentials. Each route has its
 * own rate limit.
 *
 * Served at `/api/v1/account` (described in the OpenAPI document, decision 0003), accounts' sign-in too: SHADE's own routes on
 * a fixed list (`ACCOUNT_SEGMENTS`), whatever signs accounts in behind them (decision 0009).
 */
export function accountRoutes(app: Hono<AppEnv>, config: Config, document?: DescribedRoute[]): void {
  // The site's own origin, and those of the other frontends (decision 0016), kept by the runtime until a container
  // announces a change (the `site` message) or the 60-second safety re-read.
  const origin = async (requested: string, c: Context<AppEnv>): Promise<string | null> => {
    if (requested === await c.var.runtime.siteOrigin().catch(() => null)) return requested
    return (await c.var.runtime.frontendOrigins().catch((): string[] => [])).includes(requested) ? requested : null
  }
  const siteOnly = async (requested: string, c: Context<AppEnv>): Promise<string | null> =>
    requested === await c.var.runtime.siteOrigin().catch(() => null) ? requested : null
  const visitor = cors({ origin, allowMethods: ['GET', 'POST'], maxAge: 600 })
  // Accounts are the site's (decision 0009 point 3): their cookies go to the Site URL's origin only.
  const account = cors({ origin: siteOnly, allowMethods: ['GET', 'POST'], allowHeaders: ['content-type'], credentials: true, maxAge: 600 })
  // A module's account routes, and its public routes from the site's own origin: with credentials, every method.
  const moduleRoutes = cors({ origin: siteOnly, allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowHeaders: ['content-type', 'idempotency-key'], credentials: true, maxAge: 600 })

  /**
   * Whose a module's route is (`account` or `public`), else null; for a preflight, the route the browser asks to call.
   * Modules that could not be read get no credentials (the dispatcher reports the error).
   */
  const moduleRouteKind = async (c: Context<AppEnv>): Promise<'account' | 'public' | null> => {
    const [name, ...rest] = c.req.path.slice(ACCOUNT_API_PREFIX.length + 1).split('/')
    // Core's own segments (sign-in, account, errors …) are reserved names no module can take.
    if (!name || reservedNames().has(name)) return null
    const method = c.req.method === 'OPTIONS' ? (c.req.header('access-control-request-method') ?? '') : c.req.method
    const loaded = await c.var.runtime.plugins().catch(() => null)
    const match = loaded ? matchModuleRoute(loaded.routes, method, name, `/${rest.join('/')}`) : null
    const kind = match ? routeAuthKind(match.route) : null
    return kind === 'account' || kind === 'public' ? kind : null
  }

  // CORS also answers the browser's preflight (OPTIONS), which matches no route, so it is mounted on the prefix.
  // Typed as a context on any path: Hono's own type for it leaves the request's input as `any`.
  app.use(`${ACCOUNT_API_PREFIX}/*`, async (c: Context<AppEnv, string>, next) => {
    if (ACCOUNT_SEGMENTS.has(c.req.path.slice(ACCOUNT_API_PREFIX.length + 1).split('/')[0] ?? '')) return account(c, next)
    const kind = await moduleRouteKind(c)
    if (kind === 'account') return moduleRoutes(c, next)
    // A public route: with credentials for the site's own origin, without for the other frontends.
    if (kind === 'public' && await siteOnly(c.req.header('origin') ?? '', c)) return moduleRoutes(c, next)
    return visitor(c, next)
  })

  const calls = moduleDispatcher(['public', 'account'], ACCOUNT_API_PREFIX)
  // In maintenance every route here answers 503 (decision 0004 point 14), after CORS so the page can read why.
  routes(app, { prefix: ACCOUNT_API_PREFIX, middleware: [countRequests(), refuseVisitors(), defaultBodyLimit(config)], ...(document ? { document: { routes: document, tag: 'Account', auth: 'none' } } : {}) })
    // Accounts (decision 0009): the site's own pages only (`siteRule`), limited per action inside (accounts.ts).
    .get('/session', doc({ summary: 'Who is signed in: a confirmed account\'s name and address, or null', answer: AccountSessionView, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), accounts.session)
    .post('/sign-in', doc({ summary: 'Signs an account in with their address and password, and sets the session cookie', body: AccountSignInInput, answer: AccountSessionView }), moduleOn('accounts'), originGuard(siteRule), accounts.signIn)
    .post('/sign-up', doc({ summary: 'Signs an account up and sends the confirmation email; the same answer whether the address has an account or not', body: AccountSignUpInput }), moduleOn('accounts'), originGuard(siteRule), accounts.signUp)
    .post('/sign-out', doc({ summary: 'Ends the account\'s session', auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), accounts.signOutOwn)
    .post('/password-reset', doc({ summary: 'Sends a link to choose a password; the same answer whether the address has an account or not', body: AccountPasswordResetInput }), moduleOn('accounts'), originGuard(siteRule), accounts.passwordReset)
    .post('/password-reset/confirm', doc({ summary: 'Chooses a new password with the token from the reset email; confirms the address and ends every session', body: AccountNewPasswordInput }), moduleOn('accounts'), originGuard(siteRule), accounts.confirmPasswordReset)
    .post('/delete', doc({ summary: 'Deletes the signed-in account\'s own account, with the password', body: AccountPasswordInput, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), accounts.deleteOwn)
    // Bounces and complaints from Brevo (decision 0013 point 22): the token in the address, its own limit, only a hint.
    .post('/email/events/:token', doc({ summary: 'Brevo\'s webhook for bounces and complaints; a hint SHADE confirms with Brevo', bodyType: 'application/json' }), rateLimit(LIMITS.emailEvents), email.webhook)
    // Browser errors from the site's own pages (decision 0018): the site's origin only, 16 KB, 30 per IP per ten minutes.
    .post('/errors', doc({ summary: 'Reports a browser error from the site (no body, cookie or address is kept)', body: SiteErrorInput }), errors.siteOrigin, errors.reportLimit, rateLimit(LIMITS.siteErrors), errors.report)
    // Confirming an address with the link's token and the account's password (decision 0009): 10 per IP a minute.
    .post('/confirm', doc({ summary: 'Confirms an account\'s address with the token from the email and the account\'s password, and signs in', body: ConfirmAccountAddressInput }), moduleOn('accounts'), rateLimit(LIMITS.accountConfirm), accounts.confirm)
    // An account's own data (GDPR articles 15 and 20): never read from another site (`siteRule`).
    // A consent choice's receipt (decision 0017 point 6): the site's origin with credentials, so a signed-in account's is theirs.
    .post('/consent-receipt', doc({ summary: 'Keeps a consent choice as a receipt (a random id, the categories and whether each was allowed; no address or browser)', body: ConsentReceiptInput }), rateLimit(LIMITS.consentReceipt), consent.receipt)
    .get('/data', doc({ summary: 'An account\'s own data, as JSON', auth: 'accountSession' }), originGuard(siteRule), rateLimit(LIMITS.accountData), privacy.ownData)
    // The signed-in account's organisations (decision 0009): the site's own pages only (`siteRule`); each change as far as
    // their Membership goes (owner, manager or member).
    .get('/organisations', doc({ summary: 'The organisations the signed-in account belongs to, with their Membership in each', answer: MyOrganisation.array(), auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsRead), organisations.mine)
    .post('/organisations', doc({ summary: 'Starts an organisation with the signed-in account as its owner, where the team allows it', body: CreateOrganisationInput, answer: MyOrganisationView, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsWrite), organisations.createMine)
    .get('/organisations/:id', doc({ summary: 'One of the signed-in account\'s organisations: its members, and its invitations for owners and managers', answer: MyOrganisationView, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsRead), organisations.mineOne)
    .patch('/organisations/:id', doc({ summary: 'Renames the organisation (owners)', body: RenameOrganisationInput, answer: MyOrganisationView, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsWrite), organisations.renameMine)
    .get('/organisations/:id/kept', doc({ summary: 'What deleting the organisation takes with it, by kind (owners)', answer: OrganisationKept, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsRead), organisations.keptMine)
    .delete('/organisations/:id', doc({ summary: 'Deletes the organisation for good, with what it owns (owners)', auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsWrite), organisations.deleteMine)
    .post('/organisations/:id/invites', doc({ summary: 'Invites an address by email for 7 days (owners any Membership, managers members); the same answer whether it has an account or not', body: InviteToOrganisationInput, answer: MyOrganisationView, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsWrite), organisations.inviteMine)
    .delete('/organisations/:id/invites/:invite', doc({ summary: 'Withdraws an invitation', answer: MyOrganisationView, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsWrite), organisations.withdrawMine)
    .patch('/organisations/:id/members/:account', doc({ summary: 'Changes a member\'s Membership (owners); the last owner keeps theirs', body: ChangeMembershipInput, answer: MyOrganisationView, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsWrite), organisations.changeMemberMine)
    .delete('/organisations/:id/members/:account', doc({ summary: 'Removes a member (owners anyone, managers members), or leaves with one\'s own id; the last owner can\'t', auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsWrite), organisations.removeMemberMine)
    .get('/organisations/:id/roles', doc({ summary: 'The roles per organisation an owner or manager may give there, and which members have them', answer: OrganisationRoles, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsRead), organisations.rolesMine)
    .post('/organisations/:id/roles', doc({ summary: 'Gives or takes a role per organisation to a member, as far as the Membership reaches (decision 0009)', body: ChangeOrganisationRoleInput, answer: OrganisationRoles, auth: 'accountSession' }), moduleOn('accounts'), originGuard(siteRule), moduleOn('accounts'), rateLimit(LIMITS.accountOrganisationsWrite), organisations.changeRoleMine)
    // Signed links (decision 0002 point 21.8): SHADE's page (GET shows, its form POSTs), and the same as data for a
    // frontend's own page (peek, redeem). The token is the permission; each has its rate limit per IP.
    .get('/links', doc({ summary: 'The page SHADE shows for a signed link: what it is for, with a button while it works (text/html)' }), rateLimit(LIMITS.linkView), links.show)
    .post('/links', doc({ summary: 'Uses a signed link from the page SHADE shows (its form), and shows the outcome (text/html)', bodyType: 'application/x-www-form-urlencoded' }), rateLimit(LIMITS.linkUse), links.submit)
    .post('/links/peek', doc({ summary: 'What a signed link shows, without using it, for a page of a frontend', body: LinkInput }), rateLimit(LIMITS.linkView), links.peek)
    .post('/links/redeem', doc({ summary: 'Uses a signed link from a page of a frontend, with the option chosen, and answers what it shows then', body: RedeemLinkInput }), rateLimit(LIMITS.linkUse), links.redeem)
    // The modules' public and account routes (`auth: 'public'` and `'account'`); described from the modules (http/openapi.ts).
    // A WebSocket upgrade (http/sockets.ts, decision 0014 point 15) is checked as a call and answers whether to admit it.
    .on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/:name/*', (c: Context<AppEnv>) => isUpgrade(c.req.raw) ? socketUpgrade(c, ACCOUNT_API_PREFIX) : calls(c))
}
