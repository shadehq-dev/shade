import { acceptRequestId, DURATION_BUCKETS, log, metrics, parseTraceParent, runWithRequestId, span, withSettingsRead } from '@shadestack/core/services'
import type { Context, MiddlewareHandler } from 'hono'
import { routePath } from 'hono/route'
import { HEALTH_PORT_PATHS } from '../../bootstrap/listen.ts'
import type { AppEnv } from '../env.ts'

/** The methods a span is named after: anything else is `OTHER`, so a visitor can't put text in a name. */
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])

/** The request's method as a name or a label: one of `METHODS`, else `OTHER`. */
export const methodOf = (c: Context<AppEnv>): string => (METHODS.has(c.req.method) ? c.req.method : 'OTHER')

/**
 * The deepest route index the dispatch reached, per request. Hono 5 restores a request's route index once `next()`
 * returns, so after the answer it names the middleware, not the route that answered (honojs/middleware#2319); the
 * accessor below remembers the deepest index instead. Installed before `next()`, read once the request is answered.
 */
const answeredIndex = new WeakMap<object, { deepest: number }>()

/** Installs the accessor that remembers the deepest route index the dispatch reaches. Idempotent. */
export function rememberAnsweredRoute(c: Context<AppEnv>): void {
  if (answeredIndex.has(c.req)) return
  const box = { deepest: c.req.routeIndex }
  answeredIndex.set(c.req, box)
  let current = c.req.routeIndex
  Object.defineProperty(c.req, 'routeIndex', {
    configurable: true,
    get: () => current,
    set: (value: number) => {
      current = value
      if (value > box.deepest) box.deepest = value
    }
  })
}

/**
 * The pattern of the route that answered, never the path with its ids or its query string. A catch-all route (`/*`)
 * says nothing of the path, which may hold ids: it is "unmatched". Read once the request is answered.
 */
export function routeOf(c: Context<AppEnv>): string {
  const index = answeredIndex.get(c.req)?.deepest ?? c.req.routeIndex
  const pattern = routePath(c, index)
  return pattern === '/*' || pattern === '*' || pattern === '' ? 'unmatched' : pattern
}

const STATUSES = Array.from({ length: 500 }, (_, index) => String(index + 100))
const METHOD_LABELS = [...METHODS, 'OTHER']
const requestsTotal = metrics.counter({
  name: 'shade_http_requests_total',
  help: 'Requests by method, the route pattern (never the path; unmatched for a catch-all) and status.',
  labels: { method: METHOD_LABELS, route: { max: 500 }, status: STATUSES }
})
const requestSeconds = metrics.histogram({
  name: 'shade_http_request_duration_seconds',
  help: 'How long requests took, by method, route pattern and status class.',
  labels: { method: METHOD_LABELS, route: { max: 500 }, status_class: ['1xx', '2xx', '3xx', '4xx', '5xx'] },
  buckets: DURATION_BUCKETS
})

/**
 * The first middleware of every request (decision 0018 points 11.1 and 11.2): gives the request its id, sends it back as
 * `X-Request-Id`, runs everything the request does in that id (the async context, so the logger, the error log and the
 * jobs it queues all know it), and writes the request's line when it is over: method, the route's pattern (never the
 * path with its ids or its query string), status and duration — at `debug` for the health paths, which pollers ask
 * every few seconds, at `info` for everything else (decision 0018 point 11.2). An incoming `X-Request-Id` is kept only where the
 * operator trusts the proxy in front (`SHADE_TRUST_PROXY_IDS`) and it is a valid id (`acceptRequestId`).
 *
 * Also the request's span (decision 0018 point 11.3), when an exporter is set: named and tagged with the route's pattern and the
 * status only, never the path, the query, a header or the visitor. A trace of its own, unless the proxy is trusted and sent a
 * valid `traceparent` (`parseTraceParent`), which it then continues.
 */
export function requestLog(trustIds: boolean): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const requestId = acceptRequestId(c.req.header('x-request-id'), trustIds)
    c.set('requestId', requestId)
    c.header('X-Request-Id', requestId)
    const started = performance.now()
    const incoming = c.req.header('traceparent')
    const method = methodOf(c)
    // The site settings are read once in a request (withSettingsRead, read and publish speed RP4).
    rememberAnsweredRoute(c)
    await runWithRequestId(requestId, () => withSettingsRead(() => span(method, { 'http.request.method': method, 'shade.request_id': requestId }, async (current) => {
      await next()
      const route = routeOf(c)
      const status = c.res.status
      const seconds = (performance.now() - started) / 1000
      requestsTotal.inc({ method, route, status: String(status) })
      requestSeconds.observe({ method, route, status_class: `${Math.floor(status / 100)}xx` }, seconds)
      current.rename(`${method} ${route}`)
      current.set('http.route', route)
      current.set('http.response.status_code', status)
      if (status >= 500) current.fail(String(status))
      // A health probe (the image's HEALTHCHECK, a compose healthcheck, a proxy, the desktop app's wait loop) asks
      // every few seconds, so its line is debug and would only bloat an info-level log; its metric and span stay.
      const level = status >= 500 ? 'error' : HEALTH_PORT_PATHS.includes(c.req.path) ? 'debug' : 'info'
      log[level]('request', {
        method: c.req.method,
        route,
        status,
        durationMs: Math.round(performance.now() - started)
      })
    }, { root: true, kind: 'server', ...(parseTraceParent(incoming, trustIds) && incoming ? { parent: incoming } : {}) })))
  }
}
