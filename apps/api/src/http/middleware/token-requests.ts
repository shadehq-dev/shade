import { clientKey, log } from '@shadestack/core/services'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../env.ts'
import { requestMeta } from './auth.ts'
import { methodOf, rememberAnsweredRoute, routeOf } from './request-log.ts'

/**
 * Records each call an API token made once it is answered (decision 0010 point 14): when, the method, the route's
 * pattern (never the path or the query string), the status, how long it took and the client as a keyed hash
 * (`clientKey`), never the IP. Handed to the runtime's buffer (`tokenRequests`, written in batches), so the request
 * never waits for a write, and a failure is logged, never answered. A request no token authenticated records nothing.
 */
export function recordTokenRequests(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const at = new Date()
    const started = performance.now()
    rememberAnsweredRoute(c)
    await next()
    const tokenId = c.var.apiTokenId
    if (!tokenId) return
    try {
      const ip = requestMeta(c).ip
      c.var.runtime.tokenRequests.record({
        tokenId,
        at,
        method: methodOf(c),
        route: routeOf(c),
        status: c.res.status,
        durationMs: Math.round(performance.now() - started),
        clientKey: ip ? clientKey(c.var.runtime.config.APP_SECRET, ip) : null
      })
    } catch (error) {
      log.error('could not record a token\'s call', { error })
    }
  }
}
