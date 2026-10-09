import { forbidden } from '@shadecms/shade/core'
import { handleMcpHttpRequest } from '@shadecms/shade/mcp'
import { activeMcpTools } from '@shadecms/shade/plugins'
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { rateLimit } from '../../http/protection'

/**
 * /api/mcp — MCP Streamable HTTP (stateless). The token must be an `mcp` token of an active ai-role user;
 * `withToken('mcp')` is applied by the admin app. Each token may make 120 calls a minute.
 */
export const mcpRoutes = new Hono<AppEnv>()
  .all('/', rateLimit({ name: 'mcp', key: 'token', limit: 120, windowMs: 60_000 }), async (c) => {
    const ctx = c.var.ctx
    if (ctx.actor?.role !== 'ai') throw forbidden('MCP is only available to AI users')
    const body = c.req.method === 'POST' ? await c.req.json().catch(() => undefined) : undefined
    // Only the tools of plugins that are on (decision 0011).
    const tools = activeMcpTools(await c.var.runtime.plugins())
    await handleMcpHttpRequest(c.env.incoming, c.env.outgoing, body, () => ctx, { tools })
    return RESPONSE_ALREADY_SENT
  })
