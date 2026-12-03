import { bindPrincipal, forPlugin, bindRequestMember, bindRequestAccount, capabilityActive, forbidden, isAccountsOn, realtimeChannel, readPluginSettings, notFound, pluginActor, resolveAccountSession, unauthorized, accountRolesFor, type ServiceContext } from '@shadestack/core/services'
import { fromElsewhere, siteRule } from '../middleware/origin.ts'
import { jsonOf, jsonOrNothing, sendsJson } from '../input.ts'
import { DEFAULT_USER_RATE_LIMIT, installedPlugins, isModuleOn, isPluginOn, REALTIME_TOPIC, matchPluginRoute, routeAuthKind, routeAccountAbility, abilityRef, ACCOUNT_ROUTE_IP_LIMIT, type PluginRequest, type PluginRoute, type PluginRouteAuthKind, type PluginAccount } from '@shadestack/core/plugins'
import type { Context, MiddlewareHandler } from 'hono'
import type { Config } from '../../config.ts'
import { bodyLimit } from 'hono/body-limit'
import { defaultBodyLimit } from '../middleware/body-limit.ts'
import type * as z from 'zod'
import { contextFromSession, contextFromToken, forwardAuthHeaders, requestMeta } from '../middleware/auth.ts'
import { applyRateLimit, applyWebhook, withDelivery, withIdempotency } from '../middleware/protection.ts'
import { realtimeStream, wantsRealtimeUpdates } from '../realtime.ts'
import { requestContext } from '../context.ts'
import type { AppEnv } from '../env.ts'
import { PROXY_SECRET_HEADER } from '../client-ip.ts'

export type PluginAuth = PluginRouteAuthKind

/**
 * The body limit of a request to `/api/plugins/<plugin>/*`: the API's default (BODY_LIMIT_BYTES), or the larger one a
 * session route declares (`bodyLimit`, experimental: the import plugin's file). Before the body is read, so a request
 * over it is refused (413, as over the default) without reaching the handler.
 */
export function pluginBodyLimit(config: Config): MiddlewareHandler<AppEnv> {
  const fallback = defaultBodyLimit(config)
  const limits = new Map<number, MiddlewareHandler<AppEnv>>()
  return async (c, next) => {
    // The plugin's name from the path itself: this runs before the group's route has matched it.
    const [, name = '', ...rest] = c.req.path.slice('/api/plugins'.length).split('/')
    const match = matchPluginRoute((await c.var.runtime.plugins()).routes, c.req.method, name, `/${rest.join('/')}`)
    const declared = match && routeAuthKind(match.route) === 'session' ? match.route.bodyLimit : undefined
    if (declared === undefined) return fallback(c, next)
    if (!limits.has(declared)) limits.set(declared, bodyLimit({ maxSize: declared }))
    return limits.get(declared)!(c, next)
  }
}

/**
 * Runs a plugin route. Two mounts with separate prefixes, so a proxy can send visitors' traffic to the
 * public role by path:
 * - `/api/plugins/<plugin>/*` (admin role): routes with `auth: 'session'` or `'token'`.
 * - `/api/v1/account/<plugin>/*` (public role): routes with `auth: 'public'`, `'account'` or `{ account: '<ability>' }`.
 *   An account route never answers on the admin mount, so an account's session never reaches the admin (decisions 0010,
 *   0009). One that needs an ability answers 403 unless one of the account's roles gives it (decision 0009), read from the
 *   memberships on every request, before the handler runs.
 * Authentication happens after matching because the route decides its own auth mode.
 * Routes of plugins that are switched off answer 404, like unknown ones (decision 0011), and so do those of a plugin
 * whose optional `http` capability an admin left off (decision 0011).
 * Who the handler acts as: on session and token routes the team member or token (their own rights, never more; a
 * session route also takes an automation token, decision 0010 point 14, within its owner's rights and its actions,
 * unless it is `personal`); on public and account routes, which no team member calls, the plugin's own actor, with what
 * its `uses` lists (decision 0011).
 * What the answer's cache and security headers are is SHADE's, never the handler's (decision 0013 point 18): the app
 * sets them from the route once the answer is final (`finishPluginAnswer`, http/plugin-answers.ts): a public GET route's
 * declared `cache` on a 200 answer that sets no cookie, `no-store` on everything else, and the SVG policy on an SVG.
 * A realtime route (decision 0014 point 11) asked for `text/event-stream` runs as any call, then streams its answer's
 * topic's updates instead of the answer (http/realtime.ts); while its plugin's optional `realtime` capability is off, or an admin
 * has the realtime module switched off (decision 0003 point 20.5), it answers as usual, and the page's repeat asks again instead.
 */
export function pluginDispatcher(allowed: readonly PluginAuth[], mountPrefix: '/api/plugins' | '/api/v1/account') {
  return async (c: Context<AppEnv>): Promise<Response> => {
    // Whatever answers from here on (a refusal, a limit, the handler, an error) gets the headers SHADE sets on every
    // plugin answer once it is final (http/plugin-answers.ts): no-store until a public GET route with a cache matched.
    c.set('pluginAnswer', { auth: null, method: null })
    const { match, auth, declared } = await matchedRoute(c, allowed, mountPrefix)
    const { route } = match
    c.set('pluginAnswer', { auth, method: route.method, cache: route.cache, plugin: match.plugin })
    const limitName = `${match.plugin}:${route.method} ${route.path}`
    const limit = await applyRouteLimits(c, route, auth, limitName)
    const { ctx, account } = await routeContext(c, match, auth, limit, limitName)
    const rawBody = ['POST', 'PUT', 'PATCH'].includes(c.req.method) ? await c.req.text() : undefined
    const deliveryId = route.webhook ? await webhookDelivery(c, ctx, match.plugin, route.webhook, rawBody ?? '', limitName) : null
    const request = pluginRequest(c, match, rawBody, account)
    if (route.crossOrigin) c.set('crossOrigin', true)
    const run = () => runRoute(c, { ctx, match, request, declared, limitName })
    if (route.webhook) return withDelivery(c, deliveryId, limitName, rawBody ?? '', run)
    return route.idempotent ? withIdempotency(c, rawBody ?? '', run, account ? `account:${account.id}` : undefined) : run()
  }
}

/** A plugin route a request matched: the plugin, the route and its params. */
type RouteMatch = NonNullable<ReturnType<typeof matchPluginRoute>>
/** What a plugin's manifest declares of its capabilities. */
type DeclaredCapabilities = ReturnType<typeof installedPlugins>[number]['capabilities']
/** The limit a route counts: its own, or an account route's default. */
type RouteLimit = PluginRoute['rateLimit']

/** One call of a route's handler: who it acts as, the route, the request it is handed and the route's name in limits and logs. */
interface RouteCall {
  ctx: ServiceContext
  match: RouteMatch
  request: PluginRequest
  declared: DeclaredCapabilities
  limitName: string
}

/**
 * The route the request names on this mount, or 404: unknown, of another mount's auth, of a plugin switched off, or
 * taken away with an optional capability that is off.
 */
async function matchedRoute(c: Context<AppEnv>, allowed: readonly PluginAuth[], mountPrefix: string): Promise<{ match: RouteMatch, auth: PluginAuth, declared: DeclaredCapabilities }> {
  const loaded = await c.var.runtime.plugins()
  const prefix = `${mountPrefix}/${c.req.param('name') ?? ''}`
  const match = matchPluginRoute(loaded.routes, c.req.method, c.req.param('name') ?? '', c.req.path.slice(prefix.length) || '/')
  const auth = match ? routeAuthKind(match.route) : 'session'
  if (!match || !allowed.includes(auth) || !isPluginOn(match.plugin)) throw notFound({ key: 'api.errors.unknownPluginRoute' }, 'Unknown plugin route')
  // Routes are the http capability: while an optional one is off, they are not there (decision 0011).
  const declared = installedPlugins().find(plugin => plugin.name === match.plugin)?.capabilities
  if (declared?.http?.need === 'optional' && !await capabilityActive(c.var.runtime.db, match.plugin, 'http')) {
    throw notFound({ key: 'api.errors.unknownPluginRoute' }, 'Unknown plugin route')
  }
  // Account routes are the accounts capability: while an optional one is skipped (off, or accounts' accounts off), they are
  // not there either; a required one needs accounts on before the plugin is switched on (decision 0011).
  if (auth === 'account' && declared?.accounts?.need === 'optional' && !await capabilityActive(c.var.runtime.db, match.plugin, 'accounts')) {
    throw notFound({ key: 'api.errors.unknownPluginRoute' }, 'Unknown plugin route')
  }
  return { match, auth, declared }
}

/**
 * Rate limits run before authentication, so floods are cheap to refuse; one per account needs the account first
 * (`accountContext`). An account route is also limited per IP before its session is read, however it counts its own
 * limit, so requests without a session (or with a new forged cookie each time) cannot make the API read sessions
 * endlessly. Gives the route's limit.
 */
async function applyRouteLimits(c: Context<AppEnv>, route: PluginRoute, auth: PluginAuth, limitName: string): Promise<RouteLimit> {
  const limit = route.rateLimit ?? (auth === 'account' ? DEFAULT_USER_RATE_LIMIT : undefined)
  if (auth === 'account') {
    await applyRateLimit(c, { ...ACCOUNT_ROUTE_IP_LIMIT, name: `${limitName}:ip` })
  }
  if (limit && limit.key !== 'account') {
    await applyRateLimit(c, { limit: limit.limit, windowMs: limit.windowMs, key: limit.key, name: limitName })
  }
  return limit
}

/** Who the handler acts as, per the route's auth, and the account that calls an account route. */
async function routeContext(c: Context<AppEnv>, match: RouteMatch, auth: PluginAuth, limit: RouteLimit, limitName: string): Promise<{ ctx: ServiceContext, account?: PluginAccount }> {
  if (auth === 'session') return { ctx: await sessionContext(c, match) }
  if (auth === 'token') return { ctx: await contextFromToken(c, 'content') }
  if (auth === 'account') return accountContext(c, match, limit, limitName)
  // Nobody signed in: the plugin acts as itself, with what its `uses` lists (decision 0011).
  const ctx = bindPrincipal(requestContext(c.var.runtime, 'api'), pluginActor(match.plugin))
  return { ctx }
}

/** A session route's team member (401 without one), or an automation token unless the route is personal. */
async function sessionContext(c: Context<AppEnv>, { plugin, route }: RouteMatch): Promise<ServiceContext> {
  // A personal route takes the session only, never an automation token (decision 0010 point 14).
  const ctx = await contextFromSession(c, { tokens: !route.personal })
  if (!ctx.actor) throw unauthorized()
  // A member signed in with the cookie (never a token) may start work the plugin finishes later as them (`startMemberRun`, decision 0010 point 11).
  if (ctx.via === 'admin') bindRequestMember(ctx, ctx.actor.id, plugin)
  return ctx
}

/** An account route's account, with its roles as they are now and the ability the route needs; the plugin acts as itself. */
async function accountContext(c: Context<AppEnv>, { plugin, route }: RouteMatch, limit: RouteLimit, limitName: string): Promise<{ ctx: ServiceContext, account: PluginAccount }> {
  const signedIn = await signedInAccount(c)
  // The account is not an actor and holds no permissions (decision 0009): the plugin acts as itself (0011).
  const ctx = bindPrincipal(requestContext(c.var.runtime, 'api'), pluginActor(plugin))
  // Whom this request's context acts for: `assignAccountRole` gives roles only as this account (decision 0009).
  bindRequestAccount(ctx, signedIn.id, plugin)
  if (limit?.key === 'account') {
    await applyRateLimit(c, { limit: limit.limit, windowMs: limit.windowMs, key: { account: signedIn.id }, name: limitName })
  }
  // Their roles now, never from the session: a role taken away counts at once (decision 0009).
  const account = { ...signedIn, roles: await accountRolesFor(ctx.db, signedIn.id, plugin) }
  requireAccountAbility(account, route)
  return { ctx, account }
}

/**
 * A webhook route's delivery, checked against its signature (401 otherwise): its id, or null. The signing secrets are
 * the plugin's secret settings (sealed in the vault): the current one and, while the provider rotates, the previous
 * one. While both are empty every call is refused.
 */
async function webhookDelivery(c: Context<AppEnv>, ctx: ServiceContext, plugin: string, webhook: NonNullable<PluginRoute['webhook']>, rawBody: string, limitName: string): Promise<string | null> {
  const settings = await readPluginSettings(ctx, plugin)
  const secretOf = (name: string | undefined) => {
    const value = name === undefined ? undefined : settings[name]
    return typeof value === 'string' ? value : undefined
  }
  return applyWebhook(c, rawBody, limitName, webhook, [secretOf(webhook.secret), secretOf(webhook.previousSecret)])
}

/** What the handler is handed of the request. */
function pluginRequest(c: Context<AppEnv>, { params, route }: RouteMatch, rawBody: string | undefined, account: PluginAccount | undefined): PluginRequest {
  const request: PluginRequest = {
    params,
    // One value per key as a string (what query schemas expect); repeated keys stay a list.
    query: Object.fromEntries(Object.entries(c.req.queries()).map(([key, values]) => [key, values.length === 1 ? values[0]! : values])),
    // JSON when the request says so (malformed: VALIDATION). Another body that holds JSON is read as JSON too: a
    // page view sent with sendBeacon is text/plain, so no CORS preflight; anything else (a form post) is `rawBody`'s.
    body: rawBody?.trim() ? (sendsJson(c) ? jsonOf(rawBody) : jsonOrNothing(rawBody)) : undefined,
    // Without the proxy's secret (SHADE_PROXY_SECRET): it is core's, never a plugin's to read.
    headers: Object.fromEntries(Object.entries(c.req.header()).filter(([name]) => name !== PROXY_SECRET_HEADER)),
    ip: requestMeta(c).ip
  }
  if (account) request.account = account
  if (route.rawBody || route.webhook) request.rawBody = rawBody ?? ''
  return request
}

/** Runs the handler: it answers JSON, or a whole Response of its own (a small HTML page, a file). */
async function runRoute(c: Context<AppEnv>, call: RouteCall): Promise<Response> {
  const { ctx, match: { plugin, route }, request, limitName } = call
  const result = await route.handler(forPlugin(ctx, plugin), request)
  // A Response of the handler's own is copied, so SHADE can set its headers even on one with fixed headers (fetch's);
  // a page asking a realtime route for its updates listens instead (an untrusted plugin's routes answer a Response), unless
  // that Response is a refusal: it is passed on, with no stream (security review S8).
  const listening = route.realtime && wantsRealtimeUpdates(c) && isModuleOn('realtime') && (!(result instanceof Response) || result.ok)
  if (result instanceof Response && !listening) return new Response(result.body, result)
  // A route that says what it answers sends only what fits (decision 0015): pages keep the answer as that type.
  const answer = route.answer && !(result instanceof Response) ? checkedAnswer(route.answer, result ?? null, limitName) : result ?? null
  const stream = listening && route.realtime ? await realtimeAnswer(c, call, route.realtime) : null
  if (stream) return stream
  if (result instanceof Response) return new Response(result.body, result)
  return c.json(answer)
}

/**
 * The stream of a realtime route's topic's updates, or null while its optional `realtime` capability is off or it gives
 * no topic. A topic that is not 1 to 200 letters, digits and :._- is the plugin's bug: an error.
 */
async function realtimeAnswer(c: Context<AppEnv>, { match: { plugin }, request, declared, limitName }: RouteCall, topicOf: NonNullable<PluginRoute['realtime']>): Promise<Response | null> {
  if (declared?.realtime?.need === 'optional' && !await capabilityActive(c.var.runtime.db, plugin, 'realtime')) return null
  const topic = topicOf(request)
  if (topic === null || topic === undefined) return null
  if (typeof topic !== 'string' || !REALTIME_TOPIC.test(topic)) throw new Error(`The plugin route ${limitName} gave a realtime topic that is not 1 to 200 letters, digits and :._-`)
  return realtimeStream(c, realtimeChannel(plugin, topic), request.ip ?? 'unknown')
}

/**
 * 403 unless one of the account's roles gives the ability the route (or socket) needs (decision 0009). A route that needs
 * an ability SHADE cannot read (`{ account: 123 }`) is closed, never a plain account route; the loader refuses one, this
 * holds however a route got here.
 */
export function requireAccountAbility(account: PluginAccount, route: Pick<PluginRoute, 'auth'>): void {
  const ability = routeAccountAbility(route)
  if (typeof route.auth === 'object' && !abilityRef(ability)) throw forbidden({ key: 'api.errors.accountRolesRefuse' }, 'Your account roles do not allow this')
  if (ability && !account.roles.some(role => role.abilities.includes(ability))) throw forbidden({ key: 'api.errors.accountRolesRefuse' }, 'Your account roles do not allow this')
}

/**
 * What a route that says what it answers sends: the handler's answer as its schema parses it (an object's unknown keys
 * left out). An answer that doesn't fit is the plugin's bug: an error (500, in the error log), never sent.
 */
function checkedAnswer(schema: z.ZodType, answer: unknown, route: string): unknown {
  const parsed = schema.safeParse(answer)
  if (!parsed.success) throw new Error(`The plugin route ${route} answered what it doesn't declare (${parsed.error.issues.map(issue => issue.path.join('.') || 'the answer').join(', ')})`)
  return parsed.data
}

/**
 * The account an account route is called by (decision 0009), or 401: accounts must be on, and the session's
 * address confirmed. Before the session is read (403 otherwise):
 * - a request that changes something must come from the site's own origin, as Better Auth checks for its own routes:
 *   the session cookie is sent with any request to the API, so another site could otherwise post with it;
 * - no request may come from another site at all (`Sec-Fetch-Site: cross-site`, whatever the method): the session
 *   cookie (SameSite=Lax) rides along when another site links or redirects to a GET route. Account GET routes must not
 *   change anything; this keeps one that does from being used by another site all the same. The frontend reaches
 *   the account API on its own domain (same-origin) or a subdomain of the site's (same-site).
 * A renewed session cookie is passed on.
 */
export async function signedInAccount(c: Context<AppEnv>): Promise<PluginAccount> {
  const { runtime } = c.var
  if (fromElsewhere(c, await siteRule(c))) throw forbidden({ key: 'api.errors.otherSitesRefused' }, 'Requests from other sites are refused')
  if (!await isAccountsOn(runtime.db)) throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  const session = await resolveAccountSession(await runtime.accountAuth, c.req.raw.headers)
  forwardAuthHeaders(c, session.headers)
  if (!session.account) throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  return { ...session.account, roles: [] }
}
