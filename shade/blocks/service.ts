import { listBlocks, serializeBlock, type SerializedBlockDefinition } from './index'
import type { ServiceContext } from '../platform/context'
import { assertCan } from '../platform/permissions'

/** Registered block types without their Zod schemas, for the editor and MCP. Permission: `pages.read`. */
export async function listBlockTypes(ctx: ServiceContext): Promise<SerializedBlockDefinition[]> {
  assertCan(ctx.actor, 'pages.read')
  return listBlocks().map(serializeBlock)
}
