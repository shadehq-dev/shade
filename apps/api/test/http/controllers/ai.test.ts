import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import * as ai from '../../../src/http/controllers/ai.ts'

/*
 * The MCP route's own checks, before the MCP SDK sees the request. The rate limit counts requests (LIMITS.mcp), so a
 * JSON-RPC batch, which the SDK takes up to 100 messages in, would multiply it: a batch is refused.
 */
describe('POST /api/mcp', () => {
  function app() {
    const ctx = { actor: { id: '00000000-0000-4000-8000-000000000001', role: 'ai', name: 'Bot' }, via: 'mcp' }
    return new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('ctx', ctx as never)
        await next()
      })
      .onError(onError)
      .post('/api/mcp', ai.mcp)
  }
  const call = (body: unknown) => app().request('/api/mcp', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' } })
  const toolCall = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'list_collections', arguments: {} } })

  it('refuses a JSON-RPC batch of more than one message, so each tool call counts against the rate limit', async () => {
    const response = await call([toolCall(1), toolCall(2)])
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION', message: expect.stringMatching(/one MCP message per request/) } })
  })
})
