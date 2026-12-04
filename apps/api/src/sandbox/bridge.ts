import { allowedHostsOf, guardedFetch, outboundLimitOf, isShadeError, networkRefusal, OutboundFailure, OutboundRefusal, RATE_LIMIT_UNAVAILABLE, recordPermissionRefusal, sandboxCall, type BridgeContext, type OutboundVerdict } from '@shadestack/core/services'
import type { ErrorCode } from '@shadestack/core/schema'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { ERROR_STATUS } from '../http/errors.ts'
import { loggerFor } from '@shadestack/core/services'

/*
 * The bridge (decision 0011): the only way out of the sandbox. It listens on 127.0.0.1 and is reached only through
 * each module's gate worker, which adds the module's token. `/rpc` runs the module's calls (checked in core,
 * `sandboxCall`); `/egress` runs its `fetch`, to the hosts it was allowed, over https, under the same rules as a
 * trusted module's `moduleFetch` (`guardedFetch`, decision 0011 point 13): every address a host resolves to must be
 * public and the connection goes to the one checked; redirects are followed here, at most five, each checked like the
 * first; 10 seconds and 5 MB. A refusal is counted for the module.
 */

const CALL_LIMIT = 600
const CALL_WINDOW_MS = 60_000
/** Headers the module may not set on its outgoing requests, or that the gate added. */
const DROPPED_HEADERS = ['host', 'connection', 'content-length', 'cookie', 'x-shade-token', 'x-shade-target', 'cf-connecting-ip', 'x-forwarded-for']

export interface BridgeOptions {
  ctx: BridgeContext
  /** Token → module name, for the modules running now. */
  tokens: () => ReadonlyMap<string, string>
  /** For tests: the outgoing connection, given the checked address (`guardedFetch`'s `send`). */
  fetch?: typeof fetch
  /** For tests: the resolver of host names (`guardedFetch`'s `resolve`). */
  resolve?: (host: string) => Promise<string[]>
}

/** An untrusted module's hosts: named public hosts over https on the default port, nothing else (decision 0011). */
export function egressVerdict(url: URL, hosts: readonly string[]): OutboundVerdict {
  if (url.protocol !== 'https:') return { allow: false, reason: 'scheme' }
  if (!hosts.includes(url.hostname)) return { allow: false, reason: 'host' }
  if (url.port !== '') return { allow: false, reason: 'port' }
  return { allow: true }
}

const refuse = (code: ErrorCode, message: string) =>
  new Response(JSON.stringify({ error: { code, message } }), { status: ERROR_STATUS[code], headers: { 'content-type': 'application/json' } })

/** The outside host did not answer (502) or not in time (504). */
const badGateway = (message: string, status: 502 | 504) =>
  new Response(JSON.stringify({ error: { code: 'BAD_GATEWAY', message } }), { status, headers: { 'content-type': 'application/json' } })

/** An open breaker's answer to an untrusted module's call: 503, `Retry-After`, and the reason and time in the body; a call over the module's limit gets the same with 429 and reason `throttled` (decision 0011 point 13). */
const unavailable = (message: string, retryAt: number, reason: 'open' | 'throttled' = 'open') => new Response(JSON.stringify({ error: { code: 'UNAVAILABLE', message, reason, retryAt: new Date(retryAt).toISOString() } }), {
  status: reason === 'open' ? 503 : 429,
  headers: { 'content-type': 'application/json', 'retry-after': String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))) }
})

export function createBridge(options: BridgeOptions): Hono {
  const app = new Hono()
  const send = options.fetch

  function installedModuleOf(request: Request): string | null {
    const token = request.headers.get('x-shade-token')
    return token ? options.tokens().get(token) ?? null : null
  }

  /**
   * At most CALL_LIMIT calls (and requests) per module per minute, across every container of the instance: counted on
   * the counters port (Redis, decision 0007 point 3) in a window that starts at the module's first call. A refusal
   * when the call is over the limit (429), or UNAVAILABLE (503) while Redis does not answer: an untrusted module's
   * calls are never let through uncounted.
   */
  async function limited(plugin: string, refusal: string): Promise<Response | null> {
    const { counters } = options.ctx
    try {
      if (!counters) throw new Error('No counters port')
      const hit = await counters.hit(`sandbox.calls:${plugin}`, { limit: CALL_LIMIT, windowMs: CALL_WINDOW_MS })
      return hit.allowed ? null : refuse('RATE_LIMITED', refusal)
    } catch (error) {
      loggerFor(plugin).error('its calls cannot be counted', { error })
      return refuse('UNAVAILABLE', RATE_LIMIT_UNAVAILABLE)
    }
  }

  app.use('*', bodyLimit({ maxSize: 1024 * 1024, onError: () => refuse('VALIDATION', 'The call is larger than 1 MB') }))

  app.post('/rpc', async (c) => {
    const plugin = installedModuleOf(c.req.raw)
    if (!plugin) return refuse('UNAUTHORIZED', 'Unknown plugin')
    const callLimited = await limited(plugin, 'Too many calls')
    if (callLimited) return callLimited
    let sent: { method?: unknown, params?: unknown }
    try {
      sent = await c.req.json()
    } catch {
      return refuse('VALIDATION', 'The call is not JSON')
    }
    if (typeof sent.method !== 'string') return refuse('VALIDATION', 'A call names its method')
    const params = sent.params && typeof sent.params === 'object' && !Array.isArray(sent.params) ? sent.params as Record<string, unknown> : {}
    try {
      return c.json({ result: (await sandboxCall(options.ctx, plugin, sent.method, params)) ?? null })
    } catch (error) {
      if (isShadeError(error)) return refuse(error.code, error.message)
      // SHADE's own failure (Postgres away, a bug), not the module's: a 503 it may try again, never a 4xx.
      loggerFor(plugin).error(`${sent.method} failed`, { error })
      return refuse('UNAVAILABLE', 'SHADE could not answer the call')
    }
  })

  app.all('/egress', async (c) => {
    const plugin = installedModuleOf(c.req.raw)
    if (!plugin) return refuse('UNAUTHORIZED', 'Unknown plugin')
    const requestLimited = await limited(plugin, 'Too many requests')
    if (requestLimited) return requestLimited
    let target: URL
    try {
      target = new URL(c.req.header('x-shade-target') ?? '')
    } catch {
      return refuse('VALIDATION', 'No address')
    }
    const hosts = await allowedHostsOf(options.ctx, plugin)
    const headers = new Headers(c.req.raw.headers)
    for (const name of DROPPED_HEADERS) headers.delete(name)
    const method = c.req.method
    try {
      const answer = await guardedFetch(target, {
        method,
        headers,
        ...(method === 'GET' || method === 'HEAD' ? {} : { body: await c.req.arrayBuffer() })
      }, { check: url => egressVerdict(url, hosts) }, {
        owner: `package:${plugin}`,
        callsPerMinute: await outboundLimitOf(options.ctx, plugin),
        ...(send ? { send: (url, request) => send(url, { method: request.method, headers: request.headers, ...(request.body ? { body: request.body } : {}), redirect: 'manual', signal: request.signal }) } : {}),
        ...(options.resolve ? { resolve: options.resolve } : {})
      })
      const passed = new Headers()
      for (const name of ['content-type', 'cache-control', 'etag', 'last-modified', 'location']) {
        const value = answer.headers.get(name)
        if (value) passed.set(name, value)
      }
      return new Response(answer.body, { status: answer.status, headers: passed })
    } catch (error) {
      if (error instanceof OutboundRefusal) {
        await recordPermissionRefusal(options.ctx, { kind: 'package', plugin, action: 'capability.network', reason: error.reason })
        return refuse('FORBIDDEN', networkRefusal(plugin, error.target, error.reason))
      }
      // The host's breaker is open (decision 0018 point 13): a 503 with when SHADE calls it again, as a trusted module's throw says.
      if (error instanceof OutboundFailure && error.reason === 'open' && error.retryAt !== null) return unavailable(error.message, error.retryAt)
      if (error instanceof OutboundFailure && error.reason === 'throttled' && error.retryAt !== null) return unavailable(error.message, error.retryAt, 'throttled')
      if (error instanceof OutboundFailure && error.reason === 'size') return refuse('VALIDATION', 'The answer is larger than 5 MB')
      // The outside host's failure, not the module's: 504 or 502, as the API answers for a module that does not answer.
      if (error instanceof OutboundFailure && error.reason === 'timeout') return badGateway('The request took longer than 10 seconds', 504)
      return badGateway('The request failed', 502)
    }
  })

  app.notFound(() => refuse('NOT_FOUND', 'Not found'))
  return app
}
