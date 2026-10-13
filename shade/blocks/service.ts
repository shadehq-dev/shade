import { listBlocks, serializeBlock, type SerializedBlockDefinition } from './index'
import type { ServiceContext } from '../platform/context'
import { assertCan } from '../platform/permissions'
import { isAvailable } from '../platform/plugins/switch'
import { isVisitorAccountsOn } from '../features/visitors/server/visitors'

/**
 * Registered block types without their Zod schemas, for the editor and MCP. Permission: `pages.read`. Blocks of
 * plugins that are off are left out (decision 0011), and so are personal blocks while visitor accounts are off
 * (decision 22); pages keep them.
 */
export async function listBlockTypes(ctx: ServiceContext): Promise<SerializedBlockDefinition[]> {
  assertCan(ctx.actor, 'pages.read')
  const accounts = await isVisitorAccountsOn(ctx.db)
  return listBlocks().filter(block => isAvailable(block.type) && (accounts || !block.personal)).map(serializeBlock)
}
