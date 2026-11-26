import type { ServiceContext } from '../../../../kernel/context.ts'
import type { Action } from '../../../../kernel/actions.ts'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { forbidden, isShadeError, parseInput, refusedAction, refusedReason, type ShadeError } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { recordError, recordPermissionRefusal } from '../../../errors/server/index.ts'
import type { McpToolSpec } from './spec.ts'
import { isMcpForbidden, MCP_COLLECTION_VERBS, MCP_TOOLS } from './tools.ts'
import { log } from '../../../../kernel/log.ts'

/** Builds the ServiceContext for one MCP request (actor = the token's ai user, `via: 'mcp'`). */
export type McpContextFactory = () => ServiceContext | Promise<ServiceContext>

export const MCP_SERVER_INFO = { name: 'shade', version: '0.1.0' } as const

/**
 * The most array elements and object keys one tool call's arguments may hold together (the SDK's
 * `maxToolInputElements`, GHSA-46jr-4wx8-v453): without it, one request within the body limit could exhaust the
 * API's memory while the SDK validates it. Above the largest input a tool needs: an entry with a json field as large as
 * a plugin keeps one (the website plugin's page trees, at most 5000 nodes) at about 20 per node. A call over it gets an `isError` result.
 */
export const MCP_MAX_TOOL_INPUT_ELEMENTS = 100_000

export interface McpServerOptions {
  /**
   * Tools to register. Default `MCP_TOOLS`; the module loader passes `[...MCP_TOOLS, ...safe module tools]`.
   * Refuse (throw at creation) any tool whose action MCP may never reach (`isMcpForbidden`) or whose name is duplicated.
   */
  tools?: readonly McpToolSpec[]
}

const isForbidden = isMcpForbidden

/** Computed collection actions must be `collections.<slug>.<read|create|update>` — never publish or delete. */
function isAllowedComputed(action: string): boolean {
  const parts = action.split('.')
  return parts.length === 3 && parts[0] === 'collections' && (MCP_COLLECTION_VERBS as readonly string[]).includes(parts[2]!)
}

/**
 * Checks the tool list once, at creation: a forbidden static action or a duplicated name is a programming
 * error in core or a plugin, so the server refuses to start rather than expose it.
 */
function checkTools(tools: readonly McpToolSpec[]): void {
  const names = new Set<string>()
  for (const tool of tools) {
    if (names.has(tool.name)) throw new Error(`MCP tool "${tool.name}" is registered twice`)
    names.add(tool.name)
    if (typeof tool.action === 'string' && isForbidden(tool.action)) {
      throw new Error(`MCP tool "${tool.name}" uses "${tool.action}", which is never allowed over MCP`)
    }
  }
}

/** What the model sees for an expected failure: code, message and each validation issue, so it can correct itself. */
function errorText(error: ShadeError): string {
  const issues = error.issues?.map(issue => `\n- ${issue.path || '(input)'}: ${issue.message}`).join('') ?? ''
  return `${error.code}: ${error.message}${issues}`
}

/**
 * Runs one tool call with every check; never throws, so a failing tool cannot break the transport. Like the API's
 * `onError` (decision 0018), neither waited for: a permission refusal is counted for the ai user (the surge alert),
 * anything that is not a ShadeError is recorded in the error log (`source: 'api'`, `scope: 'mcp:<tool>'`).
 */
async function callTool(spec: McpToolSpec, contextFactory: McpContextFactory, args: unknown): Promise<CallToolResult> {
  let ctx: ServiceContext | undefined
  try {
    ctx = await contextFactory()
    // Parsed again here: the SDK's parsing is a convenience, the spec's schema is the contract.
    const input = parseInput(spec.input, args ?? {})
    const action: Action = typeof spec.action === 'function' ? spec.action(input) : spec.action

    // Defence in depth: the HTTP route already checks the token and role, but this server must stay safe
    // whoever calls it.
    if (ctx.via !== 'mcp') throw forbidden({ key: 'ai.errors.mcpOnly' }, 'MCP tools can only be called over MCP')
    if (ctx.actor?.role !== 'ai') throw forbidden({ key: 'ai.errors.mcpAiOnly' }, 'MCP tools are only available to AI team members')
    if (isForbidden(action) || (typeof spec.action === 'function' && !isAllowedComputed(action))) {
      // Reaching this means a tool definition is wrong, not that the model misbehaved.
      log.error(`tool "${spec.name}" computed forbidden action "${action}"`)
      throw forbidden(`"${action}" is never allowed over MCP`)
    }
    assertCan(ctx.actor, action)

    const result = await spec.handler(ctx, input)
    return { content: [{ type: 'text', text: JSON.stringify(result ?? null) }] }
  } catch (error) {
    if (isShadeError(error)) {
      const refused = refusedAction(error)
      if (refused && ctx?.actor) void recordPermissionRefusal(ctx.db, { kind: 'permission', actor: ctx.actor, action: refused, reason: refusedReason(error), via: ctx.via })
      return { isError: true, content: [{ type: 'text', text: errorText(error) }] }
    }
    // No stack traces or internals to the model.
    log.error(`tool "${spec.name}" failed`, { error })
    if (ctx) void recordError(ctx, { source: 'api', scope: `mcp:${spec.name}`, error })
    return { isError: true, content: [{ type: 'text', text: 'Internal error' }] }
  }
}

/**
 * Creates an MCP server exposing exactly `options.tools` (default `MCP_TOOLS`) — nothing else
 * (no resources, no prompts).
 *
 * Per call: build the context, re-parse the input with the spec's schema, compute the action, refuse unless
 * `ctx.via === 'mcp'`, the actor is an ai user and the action is allowed over MCP, then `assertCan` and run the
 * handler. ShadeErrors become `isError` results the model can read and correct; anything else is a generic
 * "Internal error". Rate limiting and the request size limit belong to the HTTP route; the arguments' element count
 * is limited here (`MCP_MAX_TOOL_INPUT_ELEMENTS`).
 */
export function createMcpServer(contextFactory: McpContextFactory, options: McpServerOptions = {}): McpServer {
  const tools = options.tools ?? MCP_TOOLS
  checkTools(tools)
  const server = new McpServer(MCP_SERVER_INFO, { capabilities: { tools: {} }, maxToolInputElements: MCP_MAX_TOOL_INPUT_ELEMENTS })
  for (const spec of tools) {
    server.registerTool(spec.name, {
      description: spec.description,
      inputSchema: spec.input,
      annotations: { readOnlyHint: spec.readOnly, destructiveHint: !spec.readOnly && spec.destructive === true }
    }, async (args: unknown) => callTool(spec, contextFactory, args))
  }
  return server
}
