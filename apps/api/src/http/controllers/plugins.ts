import { asPlugin, getPluginSettings, notFound, unauthorized, type ServiceContext } from '@shadecms/shade/core'
import { isPluginOn, matchPluginRoute, type PluginRequest, type PluginRoute } from '@shadecms/shade/plugins'
import type { Context } from 'hono'
import { contextFromSession, contextFromToken, requestMeta } from '../middleware/auth'
import { applyRateLimit, applyWebhookSignature, withIdempotency } from '../middleware/protection'
import { baseContext } from '../context'
import type { AppEnv } from '../env'

export type PluginAuth = NonNullable<PluginRoute['auth']>

/**
 * Runs a plugin route. Two mounts with separate prefixes, so a proxy can send visitor traffic to the
 * public role by path:
 * - `/api/plugins/<plugin>/*` (admin role): routes with `auth: 'session'` or `'token'`.
 * - `/api/v1/visitor/<plugin>/*` (public role): routes with `auth: 'public'`.
 * Authentication happens after matching because the route decides its own auth mode.
 * Routes of plugins that are switched off answer 404, like unknown ones (decision 0011).
 */
export function pluginDispatcher(allowed: readonly PluginAuth[], mountPrefix: '/api/plugins' | '/api/v1/visitor') {
  return async (c: Context<AppEnv>): Promise<Response> => {
    const loaded = await c.var.runtime.plugins()
    const prefix = `${mountPrefix}/${c.req.param('name') ?? ''}`
    const match = matchPluginRoute(loaded.routes, c.req.method, c.req.param('name') ?? '', c.req.path.slice(prefix.length) || '/')
    const auth = match?.route.auth ?? 'session'
    if (!match || !allowed.includes(auth) || !isPluginOn(match.plugin)) throw notFound('Unknown plugin route')
    const { route } = match

    // Rate limits run before authentication, so floods are cheap to refuse.
    if (route.rateLimit) {
      const limited = await applyRateLimit(c, { ...route.rateLimit, name: `${match.plugin}:${route.method} ${route.path}` })
      if (limited) return limited
    }

    let ctx: ServiceContext
    if (auth === 'session') {
      ctx = await contextFromSession(c)
      if (!ctx.actor) throw unauthorized()
    } else if (auth === 'token') {
      ctx = await contextFromToken(c, 'read')
    } else {
      ctx = baseContext(c.var.runtime, 'api')
    }

    const hasBody = ['POST', 'PUT', 'PATCH'].includes(c.req.method)
    const rawBody = hasBody ? await c.req.text() : undefined
    if (route.webhook) {
      // The signing secret is one of the plugin's secret settings; while it is empty every call is refused.
      const secret = (await getPluginSettings(ctx, match.plugin))[route.webhook.secret]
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
    if (route.rawBody || route.webhook) request.rawBody = rawBody ?? ''
    if (route.crossOrigin) c.set('crossOrigin', true)
    // A handler answers JSON, or a whole Response of its own (a small HTML page, a file).
    const run = async () => {
      const result = await route.handler(asPlugin(ctx, match.plugin), request)
      return result instanceof Response ? result : c.json(result ?? null)
    }
    return route.idempotent ? withIdempotency(c, rawBody ?? '', run) : run()
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
