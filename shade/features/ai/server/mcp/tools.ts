import type { Action } from '../../../../platform/actions'
import { listDataSources } from '../../../data/server'
import type { NodeTree } from '@shadestack/tree'
import { BlockId, BlockType, blockToNode, createBlockNode, getBlock, insertBlockNode, moveBlockNode, removeBlockNode, TreeOperationError, updateBlockNode } from '../../../../blocks'
import { listBlockTypes } from '../../../../blocks/service'
import { CreatePageInput, PageStatus } from '../../../pages/shared'
import { createPage, getPage, getPageDraftIn, listPages, saveDraft, translatePageBlock } from '../../../pages/server'
import { getPublishedLayout } from '../../../layout/server'
import { listMedia, updateMedia } from '../../../media/server/media'
import type { Media } from '../../../media/shared'
import { Id, ListQuery } from '../../../../platform/common'
import type { ServiceContext } from '../../../../platform/context'
import { conflict, validation } from '../../../../platform/errors'
import { isAvailable } from '../../../../platform/plugins/switch'
import * as z from 'zod'
import { COLLECTION_TOOLS } from './collection-tools'
import { defineTool, type McpToolSpec } from './spec'

/*
 * Every tool the AI can call. AI actors are `ai`-role users: reads plus drafts only.
 * Write tools always go through `saveDraft` (with the draft's version as baseVersionId), so AI edits
 * are versioned, attributable (`via: 'mcp'`), reviewable and never live until a human publishes.
 *
 * Page content is a node tree (decision 0058): `{ version, nodes }`, each block a component node naming its block
 * type, its props as `{ kind: 'literal', value }` and its child blocks in `slots.children`. The block tools take a
 * block's plain props and change the tree with the blocks field's node tree operations; the save runs the same gate as
 * every other save (`validateBlocksValue`): no embed, no binding, no node that isn't a block.
 */

const position = z.object({
  parentId: BlockId.nullable().describe('Container block id, or null for the top level of the page'),
  index: z.number().int().min(0).describe('Position among the siblings, 0 = first')
})

/** What the model needs of an image: enough to pick one and to look at it, not storage internals. */
const mediaSummary = (media: Media) => ({
  id: media.id,
  filename: media.filename,
  alt: media.alt,
  width: media.width,
  height: media.height,
  url: media.url
})

/**
 * Loads the page's draft, applies `edit` and saves the result as a new draft version based on the draft it
 * started from (so a concurrent human edit gives CONFLICT instead of being overwritten). With `baseVersionId` (the
 * `draftVersionId` the model read with `get_page`), a draft that changed since is refused too (CONFLICT): the model
 * would otherwise edit a tree it has not seen. An impossible tree operation becomes a VALIDATION error with the
 * operation's message, which the model can act on.
 */
async function editDraft(
  ctx: ServiceContext,
  pageId: string,
  note: string,
  edit: (tree: NodeTree) => NodeTree,
  baseVersionId?: string
): Promise<{ pageId: string, draftVersionId: string }> {
  const page = await getPage(ctx, pageId)
  if (baseVersionId && baseVersionId.toLowerCase() !== (page.draft?.id ?? null)) {
    throw conflict('The page changed since you read it: call get_page again and redo the edit on the current draft')
  }
  let content: NodeTree
  try {
    content = edit(page.draft?.content ?? { version: 2, nodes: [] })
  } catch (error) {
    if (error instanceof TreeOperationError) throw validation(error.message)
    throw error
  }
  const version = await saveDraft(ctx, page.id, { content, baseVersionId: page.draft?.id ?? null, note })
  return { pageId: page.id, draftVersionId: version.id }
}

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

export const listPagesTool = defineTool({
  name: 'list_pages',
  description: 'List pages with title, slug, status and whether they have unpublished changes. Use search to filter by title or slug.',
  action: 'collections.pages.read',
  readOnly: true,
  input: ListQuery.pick({ search: true, page: true, perPage: true }).extend({ status: PageStatus.optional() }),
  handler: async (ctx, input) => {
    const result = await listPages(ctx, input)
    return {
      ...result,
      items: result.items.map(page => ({
        id: page.id,
        title: page.title,
        slug: page.slug,
        status: page.status,
        hasUnpublishedChanges: page.hasUnpublishedChanges
      }))
    }
  }
})

export const getPageTool = defineTool({
  name: 'get_page',
  description: 'Get a page with its current draft content: a node tree ({ version, nodes }) whose nodes are blocks, each { id, type: "component", component: <block type>, variant, props: { <name>: { kind: "literal", value } }, slots: { children: [child blocks] } }. Call this before editing a page. With `locale` (one of the site\'s other languages), the text is in that language and `untranslated` lists the paths that still show the default language\'s text.',
  action: 'collections.pages.read',
  readOnly: true,
  input: z.object({ pageId: Id, locale: z.string().max(10).optional() }),
  handler: async (ctx, input) => {
    const page = await getPage(ctx, input.pageId)
    if (input.locale) {
      // The draft in that language (decision 0015): translated text, the default language's where there is none.
      const { content, missing } = await getPageDraftIn(ctx, page.id, input.locale)
      return { id: page.id, title: page.title, locale: input.locale, draftVersionId: page.draft?.id ?? null, content, untranslated: missing }
    }
    return {
      id: page.id,
      title: page.title,
      slug: page.slug,
      status: page.status,
      seo: page.seo,
      hasUnpublishedChanges: page.hasUnpublishedChanges,
      // Pass this back as `baseVersionId` to the write tools: they refuse when the draft changed since.
      draftVersionId: page.draft?.id ?? null,
      content: page.draft?.content ?? { version: 2, nodes: [] }
    }
  }
})

/** A field as the model needs it: name, kind, label and, for a choice, its options. */
const fieldInfo = (field: { name: string, kind: string, label: string, options?: unknown }) => ({ name: field.name, kind: field.kind, label: field.label, ...(field.options !== undefined ? { options: field.options } : {}) })

export const listDataSourcesTool = defineTool({
  name: 'list_data_sources',
  description: 'List the data sources a List or Cards block can show (decision 0013): the name of each source (for `props.source`), its settings (for `props.parameters`) and the fields of its items (for `props.show` and bindings like `{ "bind": "title" }`).',
  action: 'site.read',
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
  description: 'List available block types with their fields, variants, default props and nesting rules. Use it to build valid props for add_block and update_block_props.',
  action: 'site.read',
  readOnly: true,
  input: z.object({}),
  handler: async (ctx) => {
    const blocks = await listBlockTypes(ctx)
    return blocks.map(block => ({ ...block, propsSchema: propsJsonSchema(block.type) }))
  }
})

export const getLayoutTool = defineTool({
  name: 'get_layout',
  description: 'Get the published navigation and footer, for context (read-only; the AI cannot edit the layout).',
  action: 'site.read',
  readOnly: true,
  input: z.object({}),
  handler: async (ctx) => {
    const [navigation, footer] = await Promise.all([getPublishedLayout(ctx, 'navigation'), getPublishedLayout(ctx, 'footer')])
    return { navigation, footer }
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

export const createDraftPageTool = defineTool({
  name: 'create_draft_page',
  description: 'Create a new unpublished page. A human must review and publish it. Slugs are lowercase words separated by dashes.',
  action: 'collections.pages.create',
  readOnly: false,
  input: CreatePageInput.pick({ title: true, slug: true, content: true }),
  handler: async (ctx, input) => {
    const page = await createPage(ctx, input)
    return { pageId: page.id, slug: page.slug, status: page.status, draftVersionId: page.draft?.id ?? null }
  }
})

export const addBlockTool = defineTool({
  name: 'add_block',
  description: 'Add a block to a page draft. Props not given use the block defaults; they are validated against the block type (see list_block_types).',
  action: 'collections.pages.update',
  readOnly: false,
  input: z.object({
    pageId: Id,
    type: BlockType,
    variant: z.string().optional(),
    props: z.record(z.string(), z.unknown()).default({}),
    position,
    baseVersionId: Id.optional().describe('The draftVersionId from get_page: refused when the draft changed since')
  }),
  handler: async (ctx, input) => {
    // Unknown types and blocks of plugins that are off: a readable error instead of createBlockNode's crash.
    const definition = getBlock(input.type)
    if (!definition || !isAvailable(input.type)) throw validation(`Unknown block type "${input.type}". Call list_block_types for the available types.`)
    const node = blockToNode(createBlockNode(input.type, { ...(input.variant !== undefined ? { variant: input.variant } : {}), props: input.props }))
    const saved = await editDraft(ctx, input.pageId, `AI added a ${definition.label} block`, tree => insertBlockNode(tree, node, input.position), input.baseVersionId)
    return { ...saved, blockId: node.id }
  }
})

export const updateBlockPropsTool = defineTool({
  name: 'update_block_props',
  description: 'Change props of a block in a page draft. Only the given props change (shallow merge).',
  action: 'collections.pages.update',
  readOnly: false,
  input: z.object({
    pageId: Id,
    blockId: BlockId,
    props: z.record(z.string(), z.unknown()),
    baseVersionId: Id.optional().describe('The draftVersionId from get_page: refused when the draft changed since')
  }),
  handler: async (ctx, input) => {
    const saved = await editDraft(ctx, input.pageId, 'AI changed a block', tree => updateBlockNode(tree, input.blockId, { props: input.props }), input.baseVersionId)
    return { ...saved, blockId: input.blockId }
  }
})

export const moveBlockTool = defineTool({
  name: 'move_block',
  description: 'Move a block (with its children) to another position in the same page draft.',
  action: 'collections.pages.update',
  readOnly: false,
  input: z.object({
    pageId: Id,
    blockId: BlockId,
    position,
    baseVersionId: Id.optional().describe('The draftVersionId from get_page: refused when the draft changed since')
  }),
  handler: async (ctx, input) => {
    const saved = await editDraft(ctx, input.pageId, 'AI moved a block', tree => moveBlockNode(tree, input.blockId, input.position), input.baseVersionId)
    return { ...saved, blockId: input.blockId }
  }
})

export const removeBlockFromDraftTool = defineTool({
  name: 'remove_block_from_draft',
  description: 'Remove a block (and its children) from a page draft. The published page is unaffected, and history keeps the old version.',
  action: 'collections.pages.update',
  readOnly: false,
  input: z.object({
    pageId: Id,
    blockId: BlockId,
    baseVersionId: Id.optional().describe('The draftVersionId from get_page: refused when the draft changed since')
  }),
  handler: async (ctx, input) => {
    return editDraft(ctx, input.pageId, 'AI removed a block', tree => removeBlockNode(tree, input.blockId), input.baseVersionId)
  }
})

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

/** The complete MCP surface, in the order clients list them. */
export const translateBlockTool = defineTool({
  name: 'translate_block',
  description: 'Translate the text of one block of a page draft into another of the site\'s languages. `props` holds the translated text props only (strings, and repeater items with their ids); other blocks and languages keep their translations. Read the page with get_page and `locale` first.',
  action: 'collections.pages.update',
  readOnly: false,
  input: z.object({
    pageId: Id,
    locale: z.string().max(10),
    blockId: BlockId,
    props: z.record(z.string(), z.unknown())
  }),
  handler: async (ctx, input) => {
    const version = await translatePageBlock(ctx, input.pageId, { locale: input.locale, blockId: input.blockId, props: input.props, note: `AI translated a block into ${input.locale}` })
    return { pageId: input.pageId, locale: input.locale, blockId: input.blockId, draftVersionId: version.id }
  }
})

export const MCP_TOOLS: readonly McpToolSpec[] = [
  ...COLLECTION_TOOLS,
  listPagesTool,
  getPageTool,
  listBlockTypesTool,
  listDataSourcesTool,
  getLayoutTool,
  searchMediaTool,
  listMediaWithoutAltTextTool,
  createDraftPageTool,
  addBlockTool,
  updateBlockPropsTool,
  translateBlockTool,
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
  'redirects.read',
  'redirects.manage',
  'releases.read',
  'releases.manage',
  'collections.pages.publish',
  'collections.pages.delete',
  'media.upload',
  'media.delete',
  'theme.update',
  'settings.read',
  'settings.update',
  'private.read',
  'visitors.groups',
  'users.read',
  'users.manage',
  'tokens.read',
  'tokens.manage',
  'audit.read',
  'errors.read',
  'errors.manage',
  'deploy.read',
  'deploy.trigger',
  'deploy.report'
]
