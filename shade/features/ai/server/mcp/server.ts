import type { ServiceContext } from '../../../../platform/context'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { McpToolSpec } from './spec'
import { MCP_TOOLS } from './tools'

/** Builds the ServiceContext for one MCP request (actor = the token's ai user, `via: 'mcp'`). */
export type McpContextFactory = () => ServiceContext | Promise<ServiceContext>

export const MCP_SERVER_INFO = { name: 'shade', version: '0.1.0' } as const

export interface McpServerOptions {
  /**
   * Tools to register. Default `MCP_TOOLS`; the module loader passes `[...MCP_TOOLS, ...safe module tools]`.
   * Refuse (throw at creation) any tool whose action is in MCP_FORBIDDEN_ACTIONS or whose name is duplicated.
   */
  tools?: readonly McpToolSpec[]
}

/**
 * Creates an MCP server exposing exactly `options.tools` (default `MCP_TOOLS`) — nothing else
 * (no resources, no prompts).
 *
 * Implementation (official SDK, `new McpServer(MCP_SERVER_INFO, { capabilities: { tools: {} } })`):
 * - For each spec: `server.registerTool(spec.name, { description, inputSchema: spec.input.shape,
 *   annotations: { readOnlyHint: spec.readOnly, destructiveHint: !spec.readOnly && spec.name === 'remove_block_from_draft' } }, cb)`.
 * - In `cb`, per call:
 *   1. `ctx = await contextFactory()`.
 *   2. `input = parseInput(spec.input, args)` again (never trust the SDK's parsing alone).
 *   3. `action = typeof spec.action === 'function' ? spec.action(input) : spec.action`.
 *   4. Defence in depth: refuse unless `ctx.via === 'mcp'`, `ctx.actor?.role === 'ai'`, the action is not in
 *      `MCP_FORBIDDEN_ACTIONS`, and computed collection actions end in one of `MCP_COLLECTION_VERBS`
 *      (log loudly if hit — it means a tool is wrong). Then `assertCan(ctx.actor, action)`.
 *   5. `result = await spec.handler(ctx, input)` (collection tools also check the collection's `ai` option) → `{ content: [{ type: 'text', text: JSON.stringify(result) }] }`.
 *   6. ShadeError → `{ isError: true, content: [{ type: 'text', text: '<code>: <message>' + issues }] }` so the
 *      model can correct itself. Other errors → generic "Internal error" (no stack traces to the model).
 * - Rate limiting / size limits belong to the HTTP route.
 */
export function createMcpServer(_contextFactory: McpContextFactory, _options: McpServerOptions = {}): McpServer {
  void MCP_TOOLS
  // TODO(06-mcp)
  throw new Error('Not implemented')
}
