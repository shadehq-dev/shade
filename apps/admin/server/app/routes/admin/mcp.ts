import { forbidden } from '@shadecms/shade/core'
import { handleMcpHttpRequest } from '@shadecms/shade/mcp'
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'

/**
 * /api/mcp — MCP Streamable HTTP (stateless). The token must be an `mcp` token of an active ai-role user;
 * `withToken('mcp')` is applied by the admin app.
 * TODO(06-mcp): per-token rate limiting (rateLimit({ key: 'token', … })).
 */
export const mcpRoutes = new Hono<AppEnv>()
  .all('/', async (c) => {
    const ctx = c.var.ctx
    if (ctx.actor?.role !== 'ai') throw forbidden('MCP is only available to AI users')
    const body = c.req.method === 'POST' ? await c.req.json().catch(() => undefined) : undefined
    const { mcpTools } = await c.var.runtime.plugins()
    await handleMcpHttpRequest(c.env.incoming, c.env.outgoing, body, () => ctx, { tools: mcpTools })
    return RESPONSE_ALREADY_SENT
  })
