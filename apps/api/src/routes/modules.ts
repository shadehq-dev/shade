import { notFound, unauthorized, type ServiceContext } from '@shadecms/shade/core'
import { matchModuleRoute, type ModuleRequest, type ModuleRoute } from '@shadecms/shade/modules'
import type { Context } from 'hono'
import { contextFromSession, contextFromToken, requestMeta } from '../http/auth'
import { baseContext } from '../http/context'
import type { AppEnv } from '../http/env'

export type ModuleAuth = NonNullable<ModuleRoute['auth']>

/**
 * Runs a module route. Two mounts with separate prefixes, so a proxy can send visitor traffic to the
 * public role by path:
 * - `/api/modules/<module>/*` (admin role): routes with `auth: 'session'` or `'token'`.
 * - `/api/visitor/<module>/*` (public role): routes with `auth: 'public'`.
 * Authentication happens after matching because the route decides its own auth mode.
 */
export function moduleDispatcher(allowed: readonly ModuleAuth[], mountPrefix: '/api/modules' | '/api/visitor') {
  return async (c: Context<AppEnv>): Promise<Response> => {
    const loaded = await c.var.runtime.modules()
    const prefix = `${mountPrefix}/${c.req.param('name') ?? ''}`
    const match = matchModuleRoute(loaded.routes, c.req.method, c.req.param('name') ?? '', c.req.path.slice(prefix.length) || '/')
    const auth = match?.route.auth ?? 'session'
    if (!match || !allowed.includes(auth)) throw notFound('Unknown module route')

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
    const request: ModuleRequest = {
      params: match.params,
      query: c.req.queries() as ModuleRequest['query'],
      body: rawBody ? parseJson(rawBody) : undefined,
      headers: c.req.header(),
      ip: requestMeta(c).ip
    }
    if (match.route.rawBody || match.route.webhook) request.rawBody = rawBody ?? ''
    // TODO(08-standalone-api): apply the route's `rateLimit` and `idempotency` options (http/protection.ts)
    // before calling the handler.
    return c.json(await match.route.handler(ctx, request) ?? null)
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
