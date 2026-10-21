import { asPlugin, bindRequestVisitor, capabilityActive, forbidden, isVisitorAccountsOn, readPluginSettings, notFound, pluginActor, resolveVisitorSession, unauthorized, visitorGroupsFor, type ServiceContext } from '@shadestack/core/services'
import { DEFAULT_VISITOR_RATE_LIMIT, installedPlugins, isPluginOn, matchPluginRoute, routeAuthKind, routeVisitorAbility, visitorAbilityRef, VISITOR_ROUTE_IP_LIMIT, type PluginRequest, type PluginRouteAuthKind, type PluginVisitor } from '@shadestack/core/plugins'
import type { Context } from 'hono'
import { contextFromSession, contextFromToken, forwardAuthHeaders, requestMeta } from '../middleware/auth'
import { applyRateLimit, applyWebhookSignature, withIdempotency } from '../middleware/protection'
import { baseContext } from '../context'
import type { AppEnv } from '../env'

export type PluginAuth = PluginRouteAuthKind

/** Methods that change nothing: a visitor route's origin is only checked for the others. */
const SAFE_METHODS = new Set(['GET', 'HEAD'])

/**
 * Runs a plugin route. Two mounts with separate prefixes, so a proxy can send visitor traffic to the
 * public role by path:
 * - `/api/plugins/<plugin>/*` (admin role): routes with `auth: 'session'` or `'token'`.
 * - `/api/v1/visitor/<plugin>/*` (public role): routes with `auth: 'public'`, `'visitor'` or `{ visitor: '<ability>' }`.
 *   A visitor route never answers on the admin mount, so a visitor's session never reaches the admin (decisions 0006, 0011). One that needs an ability answers 403 unless one of the visitor's groups gives it (decision 0011), read
 *   from the memberships on every request, before the handler runs.
 * Authentication happens after matching because the route decides its own auth mode.
 * Routes of plugins that are switched off answer 404, like unknown ones (decision 0007), and so do those of a plugin
 * whose optional `http` capability an admin left off (decision 0008).
 * Who the handler acts as: on session and token routes the editor or token (their own rights, never more); on public
 * and visitor routes, which no editor calls, the plugin's own actor, with what its `uses` lists (decision 0008).
 */
export function pluginDispatcher(allowed: readonly PluginAuth[], mountPrefix: '/api/plugins' | '/api/v1/visitor') {
  return async (c: Context<AppEnv>): Promise<Response> => {
    const loaded = await c.var.runtime.plugins()
    const prefix = `${mountPrefix}/${c.req.param('name') ?? ''}`
    const match = matchPluginRoute(loaded.routes, c.req.method, c.req.param('name') ?? '', c.req.path.slice(prefix.length) || '/')
    const auth = match ? routeAuthKind(match.route) : 'session'
    if (!match || !allowed.includes(auth) || !isPluginOn(match.plugin)) throw notFound('Unknown plugin route')
    // Routes are the http capability: while an optional one is off, they are not there (decision 0008).
    const declared = installedPlugins().find(plugin => plugin.name === match.plugin)?.capabilities
    if (declared?.http?.need === 'optional' && !await capabilityActive(c.var.runtime.db, match.plugin, 'http')) {
      throw notFound('Unknown plugin route')
    }
    // User routes are the users capability: while an optional one is skipped (off, or users' accounts off), they are
    // not there either; a required one needs accounts on before the plugin is switched on (decision 0008).
    if (auth === 'visitor' && declared?.users?.need === 'optional' && !await capabilityActive(c.var.runtime.db, match.plugin, 'users')) {
      throw notFound('Unknown plugin route')
    }
    const { route } = match
    const limitName = `${match.plugin}:${route.method} ${route.path}`

    // Rate limits run before authentication, so floods are cheap to refuse; one per visitor needs the visitor first.
    // A visitor route is also limited per IP before its session is read, however it counts its own limit, so
    // requests without a session (or with a new forged cookie each time) cannot make the API read sessions endlessly.
    const limit = route.rateLimit ?? (auth === 'visitor' ? DEFAULT_VISITOR_RATE_LIMIT : undefined)
    if (auth === 'visitor') {
      const limited = await applyRateLimit(c, { ...VISITOR_ROUTE_IP_LIMIT, name: `${limitName}:ip` })
      if (limited) return limited
    }
    if (limit && limit.key !== 'visitor') {
      const limited = await applyRateLimit(c, { limit: limit.limit, windowMs: limit.windowMs, key: limit.key, name: limitName })
      if (limited) return limited
    }

    let ctx: ServiceContext
    let visitor: PluginVisitor | undefined
    if (auth === 'session') {
      ctx = await contextFromSession(c)
      if (!ctx.actor) throw unauthorized()
    } else if (auth === 'token') {
      ctx = await contextFromToken(c, 'read')
    } else if (auth === 'visitor') {
      visitor = await signedInVisitor(c)
      // The visitor is not an actor and holds no permissions (decision 0011): the plugin acts as itself (0008).
      ctx = baseContext(c.var.runtime, 'api')
      ctx.actor = pluginActor(match.plugin)
      // Whom this request's context acts for: `assignVisitorGroup` gives groups only as this visitor (decision 0011).
      bindRequestVisitor(ctx, visitor.id, match.plugin)
      if (limit?.key === 'visitor') {
        const limited = await applyRateLimit(c, { limit: limit.limit, windowMs: limit.windowMs, key: { visitor: visitor.id }, name: limitName })
        if (limited) return limited
      }
      // Their groups now, never from the session: a group taken away counts at once (decision 0011).
      visitor = { ...visitor, groups: await visitorGroupsFor(ctx.db, visitor.id, match.plugin) }
      const ability = routeVisitorAbility(route)
      // A route that needs an ability SHADE cannot read (`{ visitor: 123 }`) is closed, never a plain visitor route;
      // the loader refuses one, this holds however a route got here.
      if (typeof route.auth === 'object' && !visitorAbilityRef(ability)) throw forbidden('Your visitor groups do not allow this')
      if (ability && !visitor.groups.some(group => group.abilities.includes(ability))) throw forbidden('Your visitor groups do not allow this')
    } else {
      // Nobody signed in: the plugin acts as itself, with what its `uses` lists (decision 0008).
      ctx = baseContext(c.var.runtime, 'api')
      ctx.actor = pluginActor(match.plugin)
    }

    const hasBody = ['POST', 'PUT', 'PATCH'].includes(c.req.method)
    const rawBody = hasBody ? await c.req.text() : undefined
    if (route.webhook) {
      // The signing secret is one of the plugin's secret settings; while it is empty every call is refused.
      const secret = (await readPluginSettings(ctx, match.plugin))[route.webhook.secret]
      const refused = applyWebhookSignature(c, rawBody ?? '', route.webhook.header, typeof secret === 'string' ? secret : undefined)
      if (refused) return refused
    }
    const request: PluginRequest = {
      params: match.params,
      // One value per key as a string (what query schemas expect); repeated keys stay a list.
      query: Object.fromEntries(Object.entries(c.req.queries()).map(([key, values]) => [key, values.length === 1 ? values[0]! : values])),
      body: rawBody ? parseJson(rawBody) : undefined,
      headers: c.req.header(),
      ip: requestMeta(c).ip
    }
    if (visitor) request.visitor = visitor
    if (route.rawBody || route.webhook) request.rawBody = rawBody ?? ''
    if (route.crossOrigin) c.set('crossOrigin', true)
    // A visitor's answers are theirs alone: never kept by a cache on the way.
    if (visitor) c.header('cache-control', 'no-store')
    // A handler answers JSON, or a whole Response of its own (a small HTML page, a file).
    const run = async () => {
      const result = await route.handler(asPlugin(ctx, match.plugin), request)
      return result instanceof Response ? result : c.json(result ?? null)
    }
    return route.idempotent ? withIdempotency(c, rawBody ?? '', run, visitor ? `visitor:${visitor.id}` : undefined) : run()
  }
}

/**
 * The visitor a visitor route is called by (decision 0011), or 401: visitor accounts must be on, and the session's
 * address confirmed. Before the session is read (403 otherwise):
 * - a request that changes something must come from the site's own origin, as Better Auth checks for its own routes:
 *   the session cookie is sent with any request to the API, so another site could otherwise post with it;
 * - no request may come from another site at all (`Sec-Fetch-Site: cross-site`, whatever the method): the session
 *   cookie (SameSite=Lax) rides along when another site links or redirects to a GET route. Visitor GET routes must
 *   not change anything; this keeps one that does from being used by another site all the same. The frontend reaches
 *   the visitor API on its own domain (same-origin) or a subdomain of the site's (same-site).
 * A renewed session cookie is passed on.
 */
async function signedInVisitor(c: Context<AppEnv>): Promise<PluginVisitor> {
  const { runtime } = c.var
  if (c.req.header('sec-fetch-site') === 'cross-site') throw forbidden('Requests from other sites are refused')
  if (!SAFE_METHODS.has(c.req.method)) {
    const origin = c.req.header('origin')
    if (!origin || origin !== await runtime.siteOrigin().catch(() => null)) throw forbidden('Requests from other sites are refused')
  }
  if (!await isVisitorAccountsOn(runtime.db)) throw unauthorized('Sign in first')
  const session = await resolveVisitorSession(runtime.visitorAuth, c.req.raw.headers)
  forwardAuthHeaders(c, session.headers)
  if (!session.visitor) throw unauthorized('Sign in first')
  return { ...session.visitor, groups: [] }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
