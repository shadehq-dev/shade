import * as z from 'zod'
import { listBlocks, serializeBlock, type PublicBlockType, type SerializedBlockDefinition } from './index'
import type { ServiceContext } from '../platform/context'
import { assertCan } from '../platform/permissions'
import { isAvailable } from '../platform/plugins/switch'
import { serviceStatus } from '../features/services/server'

/**
 * Registered block types without their Zod schemas, for the editor and MCP. Permission: `site.read`. Blocks of
 * plugins that are off are left out (decision 0011), and so are personal blocks while visitor accounts are off
 * (decision 22); pages keep them.
 */
export async function listBlockTypes(ctx: ServiceContext): Promise<SerializedBlockDefinition[]> {
  assertCan(ctx.actor, 'site.read')
  const accounts = (await serviceStatus(ctx.db, 'visitor-accounts')).enabled
  return listBlocks().filter(block => isAvailable(block.type) && (accounts || !block.personal)).map(serializeBlock)
}

/**
 * Every block type that can appear on the site, for other frameworks (decision 0041; `GET /api/v1/content/blocks`):
 * fields, variants, defaults and the props as JSON Schema. Blocks of plugins that are off are left out. Permission:
 * `site.read` (a read token).
 */
export async function listPublicBlockTypes(ctx: ServiceContext): Promise<PublicBlockType[]> {
  assertCan(ctx.actor, 'site.read')
  const accounts = (await serviceStatus(ctx.db, 'visitor-accounts')).enabled
  return listBlocks().filter(block => isAvailable(block.type) && (accounts || !block.personal)).map((block) => {
    const { $schema: _, ...propsSchema } = z.toJSONSchema(block.props, { io: 'output', unrepresentable: 'any' }) as Record<string, unknown>
    return { ...serializeBlock(block), propsSchema }
  })
}
