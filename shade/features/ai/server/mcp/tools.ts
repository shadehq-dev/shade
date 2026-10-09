import type { Action } from '../../../../platform/actions'
import { BlockId, BlockType } from '../../../../blocks/types'
import { CreatePageInput, PageStatus } from '../../../pages/shared/pages'
import { Id, ListQuery } from '../../../../platform/common'
import * as z from 'zod'
import { COLLECTION_TOOLS } from './collection-tools'
import { defineTool, type McpToolSpec } from './spec'

/*
 * Every tool the AI can call. AI actors are `ai`-role users: reads plus drafts only.
 * Write tools always go through `saveDraft` (with the draft's version as baseVersionId), so AI edits
 * are versioned, attributable (`via: 'mcp'`), reviewable and never live until a human publishes.
 */

const position = z.object({
  parentId: BlockId.nullable().describe('Container block id, or null for the top level of the page'),
  index: z.number().int().min(0).describe('Position among the siblings, 0 = first')
})

// ---------- read ----------

export const listPagesTool = defineTool({
  name: 'list_pages',
  description: 'List pages with title, slug, status and whether they have unpublished changes. Use search to filter by title or slug.',
  action: 'pages.read',
  readOnly: true,
  input: ListQuery.pick({ search: true, page: true, perPage: true }).extend({ status: PageStatus.optional() }),
  // TODO(06-mcp): listPages(ctx, input); return a compact list (id, title, slug, status, hasUnpublishedChanges).
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const getPageTool = defineTool({
  name: 'get_page',
  description: 'Get a page with its current draft content (block tree with ids, types, variants and props). Call this before editing a page.',
  action: 'pages.read',
  readOnly: true,
  input: z.object({ pageId: Id }),
  // TODO(06-mcp): getPage(ctx, pageId); return { page meta, draftVersionId, content }.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const listBlockTypesTool = defineTool({
  name: 'list_block_types',
  description: 'List available block types with their fields, variants, default props and nesting rules. Use it to build valid props for add_block and update_block_props.',
  action: 'pages.read',
  readOnly: true,
  input: z.object({}),
  // TODO(06-mcp): listBlockTypes(ctx). Consider including a JSON Schema of each props schema (z.toJSONSchema).
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const getLayoutTool = defineTool({
  name: 'get_layout',
  description: 'Get the published navigation and footer, for context (read-only; the AI cannot edit the layout).',
  action: 'pages.read',
  readOnly: true,
  input: z.object({}),
  // TODO(06-mcp): getPublishedLayout for navigation and footer.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const searchMediaTool = defineTool({
  name: 'search_media',
  description: 'Search the media library by filename or alt text. Returns ids usable as image props ({ "mediaId": "<id>" }).',
  action: 'media.read',
  readOnly: true,
  input: ListQuery.pick({ search: true, page: true, perPage: true }),
  // TODO(06-mcp): listMedia(ctx, { ...input, mime: 'image/*' }); return id, filename, alt, width, height, url.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const listMediaWithoutAltTextTool = defineTool({
  name: 'list_media_without_alt_text',
  description: 'List images that have no alt text yet. Pair with set_alt_text; look at the image URL before describing it.',
  action: 'media.read',
  readOnly: true,
  input: ListQuery.pick({ page: true, perPage: true }),
  // TODO(06-mcp): listMedia(ctx, { ...input, missingAlt: true }).
  handler: async () => {
    throw new Error('Not implemented')
  }
})

// ---------- write (drafts only) ----------

export const createDraftPageTool = defineTool({
  name: 'create_draft_page',
  description: 'Create a new unpublished page. A human must review and publish it. Slugs are lowercase words separated by dashes.',
  action: 'pages.create',
  readOnly: false,
  input: CreatePageInput.pick({ title: true, slug: true, content: true }),
  // TODO(06-mcp): createPage(ctx, input). Return the page id and draft version id.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const addBlockTool = defineTool({
  name: 'add_block',
  description: 'Add a block to a page draft. Props not given use the block defaults; they are validated against the block type (see list_block_types).',
  action: 'pages.update',
  readOnly: false,
  input: z.object({
    pageId: Id,
    type: BlockType,
    variant: z.string().optional(),
    props: z.record(z.string(), z.unknown()).default({}),
    position
  }),
  // TODO(06-mcp): getPage → createBlockNode(type, { variant, props }) → insertBlock → saveDraft(baseVersionId = draft.id).
  // Return the new block id. Validation issues come back as a tool error the model can fix.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const updateBlockPropsTool = defineTool({
  name: 'update_block_props',
  description: 'Change props of a block in a page draft. Only the given props change (shallow merge).',
  action: 'pages.update',
  readOnly: false,
  input: z.object({
    pageId: Id,
    blockId: BlockId,
    props: z.record(z.string(), z.unknown())
  }),
  // TODO(06-mcp): getPage → updateBlock → saveDraft.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const moveBlockTool = defineTool({
  name: 'move_block',
  description: 'Move a block (with its children) to another position in the same page draft.',
  action: 'pages.update',
  readOnly: false,
  input: z.object({ pageId: Id, blockId: BlockId, position }),
  // TODO(06-mcp): getPage → moveBlock → saveDraft.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const removeBlockFromDraftTool = defineTool({
  name: 'remove_block_from_draft',
  description: 'Remove a block (and its children) from a page draft. The published page is unaffected, and history keeps the old version.',
  action: 'pages.update',
  readOnly: false,
  input: z.object({ pageId: Id, blockId: BlockId }),
  // TODO(06-mcp): getPage → removeBlock → saveDraft.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const setAltTextTool = defineTool({
  name: 'set_alt_text',
  description: 'Set the alt text of an image: a concise description of what it shows (not "image of"), max 300 characters.',
  action: 'media.update',
  readOnly: false,
  input: z.object({ mediaId: Id, alt: z.string().trim().min(1).max(300) }),
  // TODO(06-mcp): updateMedia(ctx, mediaId, { alt }) — the service also refuses non-alt fields for ai.
  handler: async () => {
    throw new Error('Not implemented')
  }
})

/** The complete MCP surface, in the order clients list them. */
export const MCP_TOOLS: readonly McpToolSpec[] = [
  ...COLLECTION_TOOLS,
  listPagesTool,
  getPageTool,
  listBlockTypesTool,
  getLayoutTool,
  searchMediaTool,
  listMediaWithoutAltTextTool,
  createDraftPageTool,
  addBlockTool,
  updateBlockPropsTool,
  moveBlockTool,
  removeBlockFromDraftTool,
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
 * Must never be reachable over MCP, whatever the ai role's permissions become:
 * publishing, deleting, uploads, users, roles, tokens, theme, settings, webhooks/deploys, audit log.
 */
export const MCP_FORBIDDEN_ACTIONS: readonly Action[] = [
  'plugins.read',
  'plugins.manage',
  'pages.publish',
  'pages.delete',
  'media.upload',
  'media.delete',
  'theme.update',
  'settings.read',
  'settings.update',
  'users.read',
  'users.manage',
  'tokens.read',
  'tokens.manage',
  'audit.read',
  'deploy.read',
  'deploy.trigger'
]
