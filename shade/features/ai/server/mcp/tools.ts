import type { Action } from '../../../../kernel/actions'
import { listDataSources } from '../../../data/server'
import { getBlock } from '../../../../blocks'
import { listBlockTypes } from '../../../../blocks/service'
import { listMedia, updateMedia } from '../../../media/server/media'
import type { Media } from '../../../media/shared'
import { Id, ListQuery } from '../../../../kernel/common'
import * as z from 'zod'
import { COLLECTION_TOOLS } from './collection-tools'
import { defineTool, type McpToolSpec } from './spec'

/*
 * Core's tools the AI can call. AI actors are `ai`-role users: reads plus drafts only. Write tools save drafts, so AI
 * edits are versioned, attributable (`via: 'mcp'`), reviewable and never live until a human publishes. Plugins add
 * their own through the `mcp` feature part: the website plugin's page and block tools (decision 0013).
 */

/** What the model needs of an image: enough to pick one and to look at it, not storage internals. */
const mediaSummary = (media: Media) => ({
  id: media.id,
  filename: media.filename,
  alt: media.alt,
  width: media.width,
  height: media.height,
  url: media.url
})

/** JSON Schema of a block's props, so the model can build valid props; omitted when a schema cannot be expressed. */
function propsJsonSchema(type: string): unknown {
  const props = getBlock(type)?.props
  if (!props) return undefined
  try {
    return z.toJSONSchema(props, { io: 'input', unrepresentable: 'any' })
  } catch {
    return undefined
  }
}

// ---------- read ----------

/** A field as the model needs it: name, kind, label and, for a choice, its options. */
const fieldInfo = (field: { name: string, kind: string, label: string, options?: unknown }) => ({ name: field.name, kind: field.kind, label: field.label, ...(field.options !== undefined ? { options: field.options } : {}) })

export const listDataSourcesTool = defineTool({
  name: 'list_data_sources',
  description: 'List the data sources a List or Cards block can show (decision 0005): the name of each source (for `props.source`), its settings (for `props.parameters`) and the fields of its items (for `props.show` and bindings like `{ "bind": "title" }`).',
  action: 'content.read',
  readOnly: true,
  input: z.object({}),
  handler: async (ctx) => {
    const sources = await listDataSources(ctx)
    return sources.map(source => ({
      name: source.name,
      label: source.label,
      ...(source.description ? { description: source.description } : {}),
      parameters: source.parameters.map(fieldInfo),
      item: source.item.map(fieldInfo)
    }))
  }
})

export const listBlockTypesTool = defineTool({
  name: 'list_block_types',
  description: 'List available block types with their fields, variants, default props and nesting rules. Use it to build valid props for blocks fields.',
  action: 'content.read',
  readOnly: true,
  input: z.object({}),
  handler: async (ctx) => {
    const blocks = await listBlockTypes(ctx)
    return blocks.map(block => ({ ...block, propsSchema: propsJsonSchema(block.type) }))
  }
})

export const searchMediaTool = defineTool({
  name: 'search_media',
  description: 'Search the media library by filename or alt text. Returns ids usable as image props ({ "mediaId": "<id>" }).',
  action: 'media.read',
  readOnly: true,
  input: ListQuery.pick({ search: true, page: true, perPage: true }),
  handler: async (ctx, input) => {
    const result = await listMedia(ctx, { ...input, mime: 'image/*' })
    return { ...result, items: result.items.map(mediaSummary) }
  }
})

export const listMediaWithoutAltTextTool = defineTool({
  name: 'list_media_without_alt_text',
  description: 'List images that have no alt text yet. Pair with set_alt_text; look at the image URL before describing it.',
  action: 'media.read',
  readOnly: true,
  input: ListQuery.pick({ page: true, perPage: true }),
  handler: async (ctx, input) => {
    // Alt text is about images: other files never need it.
    const result = await listMedia(ctx, { ...input, mime: 'image/*', missingAlt: true })
    return { ...result, items: result.items.map(mediaSummary) }
  }
})

// ---------- write (drafts only) ----------

export const setAltTextTool = defineTool({
  name: 'set_alt_text',
  description: 'Set the alt text of an image that is not on the live site yet: a concise description of what it shows (not "image of"), max 300 characters. With `locale`, the alt text in that language. Images used by published content are refused (CONFLICT): a person sets theirs.',
  action: 'media.update',
  readOnly: false,
  input: z.object({
    mediaId: Id,
    alt: z.string().trim().min(1).max(300),
    locale: z.string().max(10).optional().describe('One of the site\'s other languages: set the alt text in that language')
  }),
  handler: async (ctx, input) => {
    const media = await updateMedia(ctx, input.mediaId, input.locale ? { translations: { [input.locale]: { alt: input.alt } } } : { alt: input.alt })
    return mediaSummary(media)
  }
})

/** Core's MCP tools, in the order clients list them; plugins add theirs (the `mcp` feature part). */
export const MCP_TOOLS: readonly McpToolSpec[] = [
  ...COLLECTION_TOOLS,
  listBlockTypesTool,
  listDataSourcesTool,
  searchMediaTool,
  listMediaWithoutAltTextTool,
  setAltTextTool
] as McpToolSpec[]

/**
 * Static actions reachable through MCP — derived from the tools, never maintained by hand. Generic collection
 * tools compute `collections.<slug>.<verb>` per call and only for read/create/update (never publish or delete).
 */
export const MCP_ALLOWED_ACTIONS: ReadonlySet<Action> = new Set(
  MCP_TOOLS.flatMap(tool => typeof tool.action === 'string' ? [tool.action] : [])
)

/** Collection verbs MCP tools may ever use. `createMcpServer` refuses any computed action outside these. */
export const MCP_COLLECTION_VERBS = ['read', 'create', 'update'] as const

/**
 * Must never be reachable over MCP, whatever the ai role's permissions become: publishing and deleting any
 * collection's entries (`isMcpForbidden`), uploads, users, roles, tokens, settings, webhooks/rebuilds, audit log.
 */
export const MCP_FORBIDDEN_ACTIONS: readonly Action[] = [
  'plugins.read',
  'plugins.manage',
  'releases.read',
  'releases.manage',
  'media.upload',
  'media.delete',
  'settings.read',
  'settings.update',
  'private.read',
  'users.roles',
  'team.read',
  'team.manage',
  'tokens.read',
  'tokens.manage',
  'audit.read',
  'errors.read',
  'errors.manage',
  'rebuild.read',
  'rebuild.trigger',
  'build.report',
  'rebuild.request'
]

/** Whether MCP may never reach `action`: one of `MCP_FORBIDDEN_ACTIONS`, or publishing or deleting any collection's entries. */
export function isMcpForbidden(action: string): boolean {
  return (MCP_FORBIDDEN_ACTIONS as readonly string[]).includes(action) || /^collections\.[^.]+\.(?:publish|delete)$/.test(action)
}
