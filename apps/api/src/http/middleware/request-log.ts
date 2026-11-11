import { acceptRequestId, log, runWithRequestId } from '@shadestack/core/services'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../env.ts'

/**
 * The first middleware of every request (decision 0033 points 1 and 2): gives the request its id, sends it back as
 * `X-Request-Id`, runs everything the request does in that id (the async context, so the logger, the error log and the
 * jobs it queues all know it), and writes the request's line when it is over: method, the route's pattern (never the
 * path with its ids or its query string), status and duration. An incoming `X-Request-Id` is kept only where the
 * operator trusts the proxy in front (`SHADE_TRUST_PROXY_IDS`) and it is a valid id (`acceptRequestId`).
 */
export function requestLog(trustIds: boolean): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const requestId = acceptRequestId(c.req.header('x-request-id'), trustIds)
    c.set('requestId', requestId)
    c.header('X-Request-Id', requestId)
    const started = performance.now()
    await runWithRequestId(requestId, async () => {
      await next()
      // A catch-all route (`/*`) says nothing of the path, which may hold ids: it is "unmatched" here.
      const pattern = c.req.routePath
      const status = c.res.status
      log[status >= 500 ? 'error' : 'info']('request', {
        method: c.req.method,
        route: pattern === '/*' || pattern === '*' ? 'unmatched' : pattern,
        status,
        durationMs: Math.round(performance.now() - started)
      })
    })
  }
}
