import { listBlocks, serializeBlock, type SerializedBlockDefinition } from './index'
import type { ServiceContext } from '../platform/context'
import { assertCan } from '../platform/permissions'
import { isAvailable } from '../platform/plugins/switch'

/** Registered block types without their Zod schemas, for the editor and MCP. Permission: `pages.read`. */
export async function listBlockTypes(ctx: ServiceContext): Promise<SerializedBlockDefinition[]> {
  assertCan(ctx.actor, 'pages.read')
  // Blocks of plugins that are off are hidden from the editor (decision 0011); pages keep them.
  return listBlocks().filter(block => isAvailable(block.type)).map(serializeBlock)
}
