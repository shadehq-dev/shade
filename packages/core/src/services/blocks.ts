import { listBlocks, serializeBlock, type SerializedBlockDefinition } from '@shadecms/blocks'
import type { ServiceContext } from '../context'
import { assertCan } from '../permissions'

/** Registered block types without their Zod schemas, for the editor and MCP. Permission: `pages.read`. */
export async function listBlockTypes(ctx: ServiceContext): Promise<SerializedBlockDefinition[]> {
  assertCan(ctx.actor, 'pages.read')
  return listBlocks().map(serializeBlock)
}
