import { allowedHostsOf, isShadeError, readCapped, sandboxCall, type BridgeContext } from '@shadestack/core/services'
import type { ErrorCode } from '@shadestack/core/schema'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { ERROR_STATUS } from '../http/errors'

/*
 * The bridge (decision 0007): the only way out of the sandbox. It listens on 127.0.0.1 and is reached only through
 * each plugin's gate worker, which adds the plugin's token. `/rpc` runs the plugin's calls (checked in core,
 * `sandboxCall`); `/egress` runs its `fetch`, to the hosts it was allowed, over https.
 */

const CALL_LIMIT = 600
const CALL_WINDOW_MS = 60_000
const EGRESS_TIMEOUT_MS = 10_000
const MAX_EGRESS_BYTES = 5 * 1024 * 1024
/** Headers the plugin may not set on its outgoing requests, or that the gate added. */
const DROPPED_HEADERS = ['host', 'connection', 'content-length', 'cookie', 'x-shade-token', 'x-shade-target', 'cf-connecting-ip', 'x-forwarded-for']

export interface BridgeOptions {
  ctx: BridgeContext
  /** Token → plugin name, for the plugins running now. */
  tokens: () => ReadonlyMap<string, string>
  /** For tests: the outgoing fetch. */
  fetch?: typeof fetch
}

const refuse = (code: ErrorCode, message: string) =>
  new Response(JSON.stringify({ error: { code, message } }), { status: ERROR_STATUS[code], headers: { 'content-type': 'application/json' } })

export function createBridge(options: BridgeOptions): Hono {
  const app = new Hono()
  const calls = new Map<string, { count: number, since: number }>()
  const outgoing = options.fetch ?? fetch

  function pluginOf(request: Request): string | null {
    const token = request.headers.get('x-shade-token')
    return token ? options.tokens().get(token) ?? null : null
  }

  /** At most CALL_LIMIT calls (and requests) per plugin per minute, in this process. */
  function limited(plugin: string): boolean {
    const now = Date.now()
    const entry = calls.get(plugin)
    if (!entry || now - entry.since > CALL_WINDOW_MS) {
      calls.set(plugin, { count: 1, since: now })
      return false
    }
    entry.count++
    return entry.count > CALL_LIMIT
  }

  app.use('*', bodyLimit({ maxSize: 1024 * 1024, onError: () => refuse('VALIDATION', 'The call is larger than 1 MB') }))

  app.post('/rpc', async (c) => {
    const plugin = pluginOf(c.req.raw)
    if (!plugin) return refuse('UNAUTHORIZED', 'Unknown plugin')
    if (limited(plugin)) return refuse('RATE_LIMITED', 'Too many calls')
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
      console.error(`[sandbox] ${plugin} ${sent.method} failed`, error)
      return refuse('VALIDATION', 'The call failed')
    }
  })

  app.all('/egress', async (c) => {
    const plugin = pluginOf(c.req.raw)
    if (!plugin) return refuse('UNAUTHORIZED', 'Unknown plugin')
    if (limited(plugin)) return refuse('RATE_LIMITED', 'Too many requests')
    let target: URL
    try {
      target = new URL(c.req.header('x-shade-target') ?? '')
    } catch {
      return refuse('VALIDATION', 'No address')
    }
    const hosts = await allowedHostsOf(options.ctx.db, plugin)
    if (target.protocol !== 'https:' || target.port !== '' || !hosts.includes(target.hostname)) {
      return refuse('FORBIDDEN', `The ${plugin} plugin may not call ${target.protocol}//${target.host}`)
    }
    const headers = new Headers(c.req.raw.headers)
    for (const name of DROPPED_HEADERS) headers.delete(name)
    const method = c.req.method
    try {
      const answer = await outgoing(target, {
        method,
        headers,
        ...(method === 'GET' || method === 'HEAD' ? {} : { body: await c.req.arrayBuffer() }),
        redirect: 'manual',
        signal: AbortSignal.timeout(EGRESS_TIMEOUT_MS)
      })
      // Read up to the cap only: a host streaming without end must not fill the API's memory.
      const body = await readCapped(answer, MAX_EGRESS_BYTES)
      if (!body) return refuse('VALIDATION', 'The answer is larger than 5 MB')
      const passed = new Headers()
      for (const name of ['content-type', 'cache-control', 'etag', 'last-modified', 'location']) {
        const value = answer.headers.get(name)
        if (value) passed.set(name, value)
      }
      return new Response(body, { status: answer.status, headers: passed })
    } catch (error) {
      return refuse('VALIDATION', error instanceof Error && error.name === 'TimeoutError' ? 'The request took longer than 10 seconds' : 'The request failed')
    }
  })

  app.notFound(() => refuse('NOT_FOUND', 'Not found'))
  return app
}
