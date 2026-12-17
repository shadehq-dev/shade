import type { ServiceContext } from '../../../../../kernel/context.ts'
import type { Action } from '../../../../../kernel/actions.ts'
import type * as z from 'zod'

/**
 * One MCP tool. The spec is the whole contract: the server registers exactly these, checks `action`
 * before calling `handler`, and nothing else in core is reachable over MCP.
 */
export interface McpToolSpec<I extends z.ZodObject = z.ZodObject> {
  /** snake_case tool name shown to the model. */
  name: string
  /** What the tool does, when to use it, and its limits — written for the model. */
  description: string
  /**
   * Permission checked with `assertCan(ctx.actor, action)` before the handler runs. Generic collection tools
   * compute it from their input (`collections.<slug>.read`) and additionally require the collection's
   * `ai` option — see `collectionTools`.
   */
  action: Action | ((input: z.output<I>) => Action)
  /** True for tools that never write. Maps to the MCP `readOnlyHint` annotation. */
  readOnly: boolean
  /** True for a write that removes something (a node, a field's value): maps to the MCP `destructiveHint` annotation, so the AI client can ask first. */
  destructive?: boolean
  input: I
  handler: (ctx: ServiceContext, input: z.output<I>) => Promise<unknown>
}

/** Keeps the input type of each spec when building the tool list. */
export function defineTool<I extends z.ZodObject>(spec: McpToolSpec<I>): McpToolSpec<I> {
  return spec
}
