import { configureLog, currentRequestId, log } from '@shadestack/core/services'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import { requestLog } from '../../../src/http/middleware/request-log.ts'

/*
 * One id and one JSON line per request (decision 0033 points 1 and 2): the id is in the response, in the async context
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
