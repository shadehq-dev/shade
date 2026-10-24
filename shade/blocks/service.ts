import * as z from 'zod'
import { listBlocks, serializeBlock, type PublishedBlockType, type SerializedBlockDefinition } from './index'
import type { ServiceContext } from '../kernel/context'
import { assertCan } from '../kernel/permissions'
import { isAvailable } from '../kernel/plugins/switch'
import { capabilityStatus } from '../features/capabilities/server'

/**
 * Registered block types without their Zod schemas, for the editor and MCP. Permission: `content.read`. Blocks of
 * plugins that are off are left out (decision 0007), and so are personal blocks while user accounts are off
 * (decision 22); pages keep them.
 */
export async function listBlockTypes(ctx: ServiceContext): Promise<SerializedBlockDefinition[]> {
  assertCan(ctx.actor, 'content.read')
  const accounts = (await capabilityStatus(ctx.db, 'user-accounts')).enabled
  return listBlocks().filter(block => isAvailable(block.type) && (accounts || !block.personal)).map(serializeBlock)
}

/**
 * Every block type that can appear on the site, for other frameworks (decision 0017; `GET /api/v1/content/blocks`):
 * fields, variants, defaults and the props as JSON Schema. Blocks of plugins that are off are left out. Permission:
 * `content.read` (a read token).
 */
export async function listPublicBlockTypes(ctx: ServiceContext): Promise<PublishedBlockType[]> {
  assertCan(ctx.actor, 'content.read')
  const accounts = (await capabilityStatus(ctx.db, 'user-accounts')).enabled
  return listBlocks().filter(block => isAvailable(block.type) && (accounts || !block.personal)).map((block) => {
    const { $schema: _, ...propsSchema } = z.toJSONSchema(block.props, { io: 'output', unrepresentable: 'any' }) as Record<string, unknown>
    return { ...serializeBlock(block), propsSchema }
  })
}
