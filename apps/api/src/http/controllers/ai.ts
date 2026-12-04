import { aiChangesInbox, countAiChangesAwaiting, forbidden, listAiChanges, revertAiChange, validation } from '@shadestack/core/services'
import { activeMcpTools } from '@shadestack/core/installed'
import { AiChangeQuery, RevertAiChangeQuery } from '@shadestack/core/schema'
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response'
import type { Ctx } from '../env.ts'
import { param, query } from '../input.ts'

/** AI changes to review and revert (routes/api.ts: /api/ai-changes). */
export const changes = async (c: Ctx) => c.json(await listAiChanges(c.var.ctx, query(c, AiChangeQuery)))
/** The Inbox's count and list of what awaits review (/api/ai-changes/count, /api/ai-changes/inbox). */
export const count = async (c: Ctx) => c.json(await countAiChangesAwaiting(c.var.ctx))
export const inbox = async (c: Ctx) => c.json(await aiChangesInbox(c.var.ctx))
export const revert = async (c: Ctx) =>
  c.json(await revertAiChange(c.var.ctx, param(c, 'versionId'), query(c, RevertAiChangeQuery)))

/**
 * MCP Streamable HTTP, stateless (routes/mcp.ts: /api/mcp). The group's middleware accepts only an `mcp` token;
 * the user must also be an active ai-role user. The MCP SDK is imported on the first call, not when the API starts.
 * One message per request: the rate limit counts requests, and the SDK would take a JSON-RPC batch of up to 100 tool
 * calls in one, so a batch of more than one message is refused.
 */
export async function mcp(c: Ctx) {
  const ctx = c.var.ctx
  if (ctx.actor?.role !== 'ai') throw forbidden({ key: 'api.errors.mcpOnlyForAi' }, 'MCP is only available to AI team members')
  const sent: unknown = c.req.method === 'POST' ? await c.req.json().catch(() => undefined) : undefined
  if (Array.isArray(sent) && sent.length > 1) throw validation({ key: 'api.errors.mcpBatch' }, 'Send one MCP message per request: batches are not accepted')
  // Only the tools of modules that are on (decision 0011).
  const tools = activeMcpTools()
  const { handleMcpHttpRequest } = await import('@shadestack/core/mcp')
  await handleMcpHttpRequest(c.env.incoming, c.env.outgoing, sent, () => ctx, { tools })
  return RESPONSE_ALREADY_SENT
}
