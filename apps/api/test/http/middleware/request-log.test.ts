import { asModule, configureLog, currentRequestId, log, trace, type ServiceContext } from '@shadestack/core/services'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import { requestLog } from '../../../src/http/middleware/request-log.ts'
import { inMemoryOtel } from '../../testing/otel.ts'

/*
 * One id and one JSON line per request (decision 0018 points 11.1 and 11.2): the id is in the response, in the async context
 * of the handler and on the lines it logs; the request line has the route's pattern, never the path.
 */

describe('the request log', () => {
  let lines: Record<string, unknown>[]
  let reset: () => void
  beforeEach(() => {
    lines = []
    reset = configureLog({ role: 'admin', format: 'json', write: line => void lines.push(JSON.parse(line) as Record<string, unknown>) })
  })
  afterEach(() => reset())

  function app(trustIds: boolean) {
    const app = new Hono<AppEnv>()
    app.use(requestLog(trustIds))
    app.onError(onError)
    app.get('/api/items/:id', (c) => {
      log.info('handled')
      return c.json({ requestId: c.var.requestId, inContext: currentRequestId() })
    })
    app.get('/boom/:id', () => {
      throw new Error('Saving failed for eva@example.org')
    })
    return app
  }

  it('gives a request an id, answers with it and logs under it', async () => {
    const response = await app(false).request('/api/items/6f1c2d3e-aaaa-bbbb-cccc-1234567890ab?email=eva@example.org')
    const id = response.headers.get('X-Request-Id')!
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(await response.json()).toEqual({ requestId: id, inContext: id })
    expect(lines.map(line => line.msg)).toEqual(['handled', 'request'])
    expect(lines[0]).toMatchObject({ requestId: id, role: 'admin' })
    // The route's pattern, not the path with its id or its query string.
    expect(lines[1]).toMatchObject({ level: 'info', requestId: id, method: 'GET', route: '/api/items/:id', status: 200, durationMs: expect.any(Number) })
    expect(JSON.stringify(lines)).not.toMatch(/6f1c2d3e|eva@example/)
  })

  it('never logs a preview link\'s token, which travels in the query (C14), answered or refused', async () => {
    const token = 'eyJ2IjoxfQ.c2lnbmVkLXByZXZpZXctdG9rZW4'
    const preview = new Hono<AppEnv>()
    preview.use(requestLog(false))
    preview.onError(onError)
    preview.get('/api/v1/content/preview', c => (c.req.query('token') === token ? c.json({ kind: 'entry' }) : c.json({}, 401)))
    preview.get('/api/v1/content/broken-preview', () => {
      throw new Error('The preview failed')
    })
    expect((await preview.request(`/api/v1/content/preview?token=${token}`)).status).toBe(200)
    expect((await preview.request(`/api/v1/content/preview?token=${token}x`)).status).toBe(401)
    expect((await preview.request(`/api/v1/content/broken-preview?token=${token}`)).status).toBe(500)
    expect(lines.filter(line => line.msg === 'request').map(line => line.route)).toEqual(['/api/v1/content/preview', '/api/v1/content/preview', '/api/v1/content/broken-preview'])
    expect(JSON.stringify(lines)).not.toContain(token)
  })

  it('logs a health probe at debug, not info, so a poller every few seconds does not bloat the log', async () => {
    reset()
    lines = []
    reset = configureLog({ role: 'admin', format: 'json', level: 'debug', write: line => void lines.push(JSON.parse(line) as Record<string, unknown>) })
    const probes = new Hono<AppEnv>()
    probes.use(requestLog(false))
    probes.onError(onError)
    probes.get('/health', c => c.json({ ok: true }))
    probes.get('/health/live', c => c.json({ ok: true }))
    probes.get('/api/items/:id', c => c.json({}))
    expect((await probes.request('/health')).status).toBe(200)
    expect((await probes.request('/health/live')).status).toBe(200)
    expect((await probes.request('/api/items/7')).status).toBe(200)
    expect(lines.filter(line => line.msg === 'request').map(line => [line.route, line.level])).toEqual([
      ['/health', 'debug'],
      ['/health/live', 'debug'],
      ['/api/items/:id', 'info']
    ])
  })

  it('ignores an incoming X-Request-Id unless the proxy in front is trusted', async () => {
    const response = await app(false).request('/api/items/1', { headers: { 'X-Request-Id': 'chosen-by-visitor' } })
    expect(response.headers.get('X-Request-Id')).not.toBe('chosen-by-visitor')
    expect(lines.every(line => line.requestId !== 'chosen-by-visitor')).toBe(true)
  })

  it('keeps a valid incoming id where the proxy is trusted, and replaces an invalid one', async () => {
    const kept = await app(true).request('/api/items/1', { headers: { 'X-Request-Id': 'edge-7f_3a' } })
    expect(kept.headers.get('X-Request-Id')).toBe('edge-7f_3a')
    expect(lines.at(-1)).toMatchObject({ requestId: 'edge-7f_3a' })
    for (const bad of ['x'.repeat(65), 'two words', 'a=b']) {
      const replaced = await app(true).request('/api/items/1', { headers: { 'X-Request-Id': bad } })
      expect(replaced.headers.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/)
    }
  })

  it('logs a failed request once as an error with its id, scrubbed, and a request line with the status', async () => {
    const response = await app(false).request('/boom/42')
    const id = response.headers.get('X-Request-Id')!
    expect(response.status).toBe(500)
    expect(lines.map(line => [line.level, line.msg])).toEqual([['error', 'request failed'], ['error', 'request']])
    expect(lines[0]).toMatchObject({ requestId: id, route: '/boom/:id', method: 'GET' })
    expect((lines[0]!.error as { message: string }).message).toBe('Saving failed for [email]')
    expect(lines[1]).toMatchObject({ status: 500, route: '/boom/:id', requestId: id })
    expect(JSON.stringify(lines)).not.toContain('/boom/42')
  })
})

/*
 * The request's span and the logs that join it (decision 0018 point 11.3): named by the route's pattern with the status, a
 * trace of its own unless the proxy is trusted and sent a valid `traceparent`, a log line with the trace id on stdout and
 * over OTLP, and nothing personal in any of it.
 */
describe('the request span', () => {
  let lines: Record<string, unknown>[]
  let reset: () => void
  let otel: ReturnType<typeof inMemoryOtel>
  beforeEach(() => {
    lines = []
    reset = configureLog({ role: 'admin', format: 'json', write: line => void lines.push(JSON.parse(line) as Record<string, unknown>) })
    otel = inMemoryOtel()
  })
  afterEach(async () => {
    reset()
    await otel.stop()
  })

  const PARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

  function app(trustIds: boolean) {
    const app = new Hono<AppEnv>()
    app.use(requestLog(trustIds))
    app.onError(onError)
    app.get('/api/items/:id', async (c) => {
      log.info('handled', { count: 1 })
      const plugin = asModule({ db: {} as never, actor: null, via: 'api', log, trace } as unknown as ServiceContext, 'shop')
      await plugin.trace('price check', async () => {}, { items: 2 })
      return c.json({ ok: true })
    })
    app.get('/boom/:id', () => {
      throw new Error('Saving failed for eva@example.org')
    })
    return app
  }
  const spans = async () => {
    await otel.flush()
    return otel.spans.getFinishedSpans()
  }

  it('is named after the route pattern, carries the status, and has a module span as its child', async () => {
    const response = await app(false).request('/api/items/6f1c2d3e-aaaa-bbbb-cccc-1234567890ab')
    const id = response.headers.get('X-Request-Id')!
    const [work, request] = await spans()
    expect(request).toMatchObject({ name: 'GET /api/items/:id', kind: 1, attributes: { 'http.request.method': 'GET', 'http.route': '/api/items/:id', 'http.response.status_code': 200, 'shade.request_id': id } })
    expect(work).toMatchObject({ name: 'price check', attributes: { plugin: 'shop', items: 2 } })
    expect(work!.parentSpanContext?.spanId).toBe(request!.spanContext().spanId)
    expect(request!.parentSpanContext).toBeUndefined()
  })

  it('marks a 500 as failed', async () => {
    await app(false).request('/boom/42')
    const [request] = await spans()
    expect(request).toMatchObject({ name: 'GET /boom/:id', status: { code: 2 }, attributes: { 'http.response.status_code': 500 } })
  })

  it('starts a new trace for every request, ignoring a traceparent, unless the proxy is trusted', async () => {
    await app(false).request('/api/items/1', { headers: { traceparent: PARENT } })
    await app(true).request('/api/items/1', { headers: { traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7' } })
    await app(true).request('/api/items/1', { headers: { traceparent: '00-00000000000000000000000000000000-00f067aa0ba902b7-01' } })
    for (const request of (await spans()).filter(item => item.name.startsWith('GET'))) {
      expect(request.spanContext().traceId).not.toBe('4bf92f3577b34da6a3ce929d0e0e4736')
      expect(request.parentSpanContext).toBeUndefined()
    }
  })

  it('continues a valid traceparent where the proxy is trusted', async () => {
    await app(true).request('/api/items/1', { headers: { traceparent: PARENT } })
    const request = (await spans()).find(item => item.name.startsWith('GET'))!
    expect(request.spanContext().traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
    expect(request.parentSpanContext?.spanId).toBe('00f067aa0ba902b7')
  })

  it('writes the trace and span ids on the stdout line and exports the line as a log record with them', async () => {
    await app(false).request('/api/items/1')
    const request = (await spans()).find(item => item.name.startsWith('GET'))!
    const { traceId, spanId } = request.spanContext()
    expect(lines.map(line => line.msg)).toEqual(['handled', 'request'])
    for (const line of lines) expect(line).toMatchObject({ traceId, spanId })
    const records = otel.logs.getFinishedLogRecords()
    expect(records.map(record => record.body)).toEqual(['handled', 'request'])
    expect(records[0]).toMatchObject({ severityText: 'INFO', spanContext: { traceId, spanId }, attributes: { count: 1 } })
    expect(records[1]!.attributes).toMatchObject({ method: 'GET', route: '/api/items/:id', status: 200 })
  })

  it('leaves the ids off a line written outside any span', () => {
    log.info('start-up')
    expect(lines[0]).not.toHaveProperty('traceId')
  })

  it('exports nothing personal: no path, query, header, cookie, body or address in any span or log record', async () => {
    const response = await app(true).request('/api/items/6f1c2d3e-aaaa-bbbb-cccc-1234567890ab?email=eva@example.org&token=abc123', {
      method: 'GET',
      headers: {
        'Cookie': 'shade_session=sess-9f8e7d',
        'Authorization': 'Bearer shd_secrettoken123',
        'X-Forwarded-For': '203.0.113.77',
        'X-Request-Id': 'edge-ok',
        'User-Agent': 'Mozilla/5.0 (Eva)',
        'Referer': 'https://example.org/eva-private'
      }
    })
    expect(response.status).toBe(200)
    await app(true).request('/boom/eva@example.org', { headers: { Cookie: 'shade_session=sess-9f8e7d' } })
    await otel.flush()
    const exported = otel.everything()
    for (const personal of ['6f1c2d3e', 'eva@example', 'abc123', 'sess-9f8e7d', 'shd_secret', '203.0.113.77', 'Mozilla', 'eva-private', 'example.org']) {
      expect(exported, personal).not.toContain(personal)
      expect(JSON.stringify(lines), personal).not.toContain(personal)
    }
  })
})
