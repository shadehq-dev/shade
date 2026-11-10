import { forbidden, listAiChanges, revertAiChange } from '@shadestack/core/services'
import { activeMcpTools } from '@shadestack/core/plugins'
import { AiChangeQuery, RevertAiChangeQuery } from '@shadestack/core/schema'
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response'
import type { Ctx } from '../env.ts'
import { param, query } from '../input.ts'

/** AI changes to review and revert (routes/api.ts: /api/ai-changes). */
export const changes = async (c: Ctx) => c.json(await listAiChanges(c.var.ctx, query(c, AiChangeQuery)))
export const revert = async (c: Ctx) =>
  c.json(await revertAiChange(c.var.ctx, param(c, 'versionId'), query(c, RevertAiChangeQuery)))

/**
 * MCP Streamable HTTP, stateless (routes/mcp.ts: /api/mcp). The group's middleware accepts only an `mcp` token;
 * the user must also be an active ai-role user. The MCP SDK is imported on the first call, not when the API starts.
 */
export async function mcp(c: Ctx) {
  const ctx = c.var.ctx
  if (ctx.actor?.role !== 'ai') throw forbidden({ key: 'api.errors.mcpOnlyForAi' }, 'MCP is only available to AI accounts')
  const sent = c.req.method === 'POST' ? await c.req.json().catch(() => undefined) : undefined
  // Only the tools of plugins that are on (decision 0007).
  const tools = activeMcpTools()
  const { handleMcpHttpRequest } = await import('@shadestack/core/mcp')
  await handleMcpHttpRequest(c.env.incoming, c.env.outgoing, sent, () => ctx, { tools })
  return RESPONSE_ALREADY_SENT
}
