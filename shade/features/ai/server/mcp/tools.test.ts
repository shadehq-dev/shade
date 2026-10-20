import type { NodeTree } from '@shadestack/tree'
import { blockView } from '../../../../blocks'
import { createServer, type Server } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as z from 'zod'
import { CORE_ACTIONS } from '../../../../platform/actions'
import type { ServiceContext } from '../../../../platform/context'
import * as tables from '../../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../platform/db/testing'
import { registerCollectionActions, resetPermissions } from '../../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../../audit/server/audit'
import { builtinCollections, clearCollections, COLLECTION_VERBS, footerCollection, navigationCollection, formsCollection, pagesCollection, postsCollection, registerCollections, type CollectionConfig } from '../../../entries/shared'
import { getEntry } from '../../../entries/server/collections'
import { createLocalStorage } from '../../../media/server/storage'
import { getMedia, updateMedia, uploadMedia } from '../../../media/server/media'
import { createPage, getPage, listPages, listPageVersions, publishPage, saveDraft } from '../../../pages/server/pages'
import { diffEntryData } from '../../../entries/shared/diff'
import { createUser } from '../../../users/server/users'
import type { User } from '../../../users/shared/auth'
import { createDraftEntryTool, getEntryTool, listCollectionsTool, listEntriesTool, updateDraftEntryTool } from './collection-tools'
import { handleMcpHttpRequest } from './http'
import { createMcpServer, type McpServerOptions } from './server'
import { defineTool, type McpToolSpec } from './spec'
import {
  addBlockTool,
  createDraftPageTool,
  getLayoutTool,
  getPageTool,
  translateBlockTool,
  listBlockTypesTool,
  listMediaWithoutAltTextTool,
  listPagesTool,
  MCP_ALLOWED_ACTIONS,
  MCP_COLLECTION_VERBS,
  MCP_FORBIDDEN_ACTIONS,
  MCP_TOOLS,
  moveBlockTool,
  removeBlockFromDraftTool,
  searchMediaTool,
  setAltTextTool,
  listDataSourcesTool,
  updateBlockPropsTool
} from './tools'
import { updateSettings } from '../../../settings/server/settings'

describe('MCP tool surface (static)', () => {
  it('registers exactly the documented tools', () => {
    expect(MCP_TOOLS.map(tool => tool.name)).toEqual([
      'list_collections',
      'list_entries',
      'get_entry',
      'create_draft_entry',
      'update_draft_entry',
      'list_pages',
      'get_page',
      'list_block_types',
      'list_data_sources',
      'get_layout',
      'search_media',
      'list_media_without_alt_text',
      'create_draft_page',
      'add_block',
      'update_block_props',
      'translate_block',
      'move_block',
      'remove_block_from_draft',
      'set_alt_text'
    ])
  })

  it('has unique tool names', () => {
    expect(new Set(MCP_TOOLS.map(tool => tool.name)).size).toBe(MCP_TOOLS.length)
  })

  it('never uses a forbidden action', () => {
    for (const action of MCP_FORBIDDEN_ACTIONS) expect(MCP_ALLOWED_ACTIONS.has(action)).toBe(false)
  })

  it('classifies every action as allowed or forbidden (new actions must be decided explicitly)', () => {
    const readOnlyExtras = ['site.read', 'media.read', 'theme.read'] // read-only, may be unused
    for (const action of CORE_ACTIONS) {
      const classified = MCP_ALLOWED_ACTIONS.has(action) || MCP_FORBIDDEN_ACTIONS.includes(action) || readOnlyExtras.includes(action)
      expect(classified, action).toBe(true)
    }
  })

  it('marks only tools with read actions as readOnly', () => {
    for (const tool of MCP_TOOLS) {
      const action = typeof tool.action === 'string' ? tool.action : tool.action({ collection: 'x' } as never)
      expect(tool.readOnly, tool.name).toBe(action.endsWith('.read'))
    }
  })

  it('computes only read/create/update actions for collection tools', () => {
    for (const tool of MCP_TOOLS) {
      if (typeof tool.action === 'string') continue
      const verb = tool.action({ collection: 'team-members' } as never).split('.').pop()
      expect(MCP_COLLECTION_VERBS, tool.name).toContain(verb)
    }
  })
})

describe('MCP server (creation)', () => {
  const tool = (name: string, action: McpToolSpec['action']) => defineTool({
    name,
    description: 'test',
    action,
    readOnly: false,
    input: z.object({}),
    handler: async () => null
  }) as McpToolSpec
  const unused = () => {
    throw new Error('unused')
  }

  it('refuses a tool with a forbidden action', () => {
    expect(() => createMcpServer(unused, { tools: [tool('publish_page', 'collections.pages.publish' as never)] })).toThrow(/never allowed over MCP/)
  })

  it('refuses duplicate tool names', () => {
    expect(() => createMcpServer(unused, { tools: [...MCP_TOOLS, tool('list_pages', 'site.read')] })).toThrow(/registered twice/)
  })
})

// Integration tests against Postgres: skipped unless SHADE_TEST_DATABASE_URL is set (see @shadestack/db/testing).

const hero = (id: string, headline: string) => ({
  id,
  type: 'hero',
  variant: 'centered',
  props: { eyebrow: '', headline, subheadline: '', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null }
})

const photo = async () => new Uint8Array(await sharp({ create: { width: 40, height: 30, channels: 3, background: '#3a7' } }).jpeg().toBuffer())

/*
 * The collection gates under test, on the built-in collections (the only ones with tables in a test database):
 * - pages: ai read + write with read/create/update for the ai role (only in this test, see below).
 * - posts: as shipped (ai read + write; the ai role has read/create/update through `access.ai`).
 * - navigation: ai read only, although the ai role may update.
 * - footer: ai off, although the ai role may read (and it may not update).
 */
const collections: CollectionConfig[] = [
  // Pages as a collection with tables to test the generic tools on (as shipped, AI reaches pages through the page tools).
  { ...pagesCollection, ai: { read: true, write: true }, access: { editor: COLLECTION_VERBS, ai: ['read', 'create', 'update'] } },
  { ...navigationCollection, ai: { read: true, write: false }, access: { editor: COLLECTION_VERBS, ai: ['read', 'update'] } },
  { ...footerCollection, ai: false, access: { editor: COLLECTION_VERBS, ai: ['read'] } },
  postsCollection,
  { ...formsCollection, ai: false }
]

describe.skipIf(!TEST_DATABASE_URL)('MCP tools (runtime)', () => {
  let test: TestDatabase
  let root: string
  let ai: User

  beforeAll(() => {
    expect(collections.map(c => c.slug)).toEqual(builtinCollections.map(c => c.slug))
    registerCollections(collections)
    registerCollectionActions(collections)
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    root = await mkdtemp(path.join(tmpdir(), 'shade-mcp-'))
    ai = await createUser(admin(), { email: 'ai@example.com', name: 'Assistant', role: 'ai' })
  })
  afterEach(async () => {
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  const context = (actor: ServiceContext['actor'], via: ServiceContext['via']): ServiceContext => ({
    db: test.db,
    actor,
    via,
    storage: createLocalStorage({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: { run: async () => {} }
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, 'admin')
  const mcp = () => context({ id: ai.id, role: 'ai', name: ai.name }, 'mcp')

  /** Calls a handler the way the server does: input parsed with the tool's schema first. */
  const call = <I extends z.ZodObject>(tool: McpToolSpec<I>, input: z.input<I>, ctx = mcp()) =>
    tool.handler(ctx, tool.input.parse(input)) as Promise<never>

  async function expectError(promise: Promise<unknown>, code: string, message?: RegExp) {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    if (message) expect((error as Error).message).toMatch(message)
  }

  async function pageWithBlocks() {
    const page = await createPage(admin(), { title: 'About', slug: 'about', content: [hero('h1', 'One'), hero('h2', 'Two')] })
    return publishPage(admin(), page.id, {})
  }

  describe('reads', () => {
    it('lists and gets pages with the draft version id and content', async () => {
      const page = await pageWithBlocks()
      const list = await call(listPagesTool, { search: 'abo' }) as { items: unknown[], total: number }
      expect(list.total).toBe(1)
      expect(list.items).toEqual([{ id: page.id, title: 'About', slug: 'about', status: 'published', hasUnpublishedChanges: false }])

      // The content is the stored node tree (decision 0058): blocks as component nodes.
      const got = await call(getPageTool, { pageId: page.id }) as { draftVersionId: string, content: { version: number, nodes: { id: string, type: string, component: string }[] } }
      expect(got.draftVersionId).toBe(page.latestVersionId)
      expect(got.content.version).toBe(2)
      expect(got.content.nodes.map(node => [node.id, node.type, node.component])).toEqual([['h1', 'component', 'hero'], ['h2', 'component', 'hero']])
    })

    it('lists the data sources with their settings and item fields', async () => {
      const sources = await call(listDataSourcesTool, {}) as { name: string, item: { name: string, kind: string }[], parameters: { name: string }[] }[]
      const posts = sources.find(source => source.name === 'collection:posts')
      expect(posts?.item).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'title', kind: 'text' })]))
      expect(posts?.parameters.map(parameter => parameter.name)).toContain('limit')
    })

    it('lists block types with fields and a props JSON schema, and the published layout', async () => {
      const blocks = await call(listBlockTypesTool, {}) as { type: string, fields: unknown[], propsSchema?: { type?: string } }[]
      const heroType = blocks.find(block => block.type === 'hero')!
      expect(heroType.fields.length).toBeGreaterThan(0)
      expect(heroType.propsSchema?.type).toBe('object')

      const layout = await call(getLayoutTool, {}) as { navigation: unknown, footer: unknown }
      expect(layout).toHaveProperty('navigation.items')
      expect(layout).toHaveProperty('footer.columns')
    })

    it('searches images and lists those without alt text', async () => {
      const media = await uploadMedia(admin(), { filename: 'team.jpg', claimedMime: 'image/jpeg', data: await photo() })
      const found = await call(searchMediaTool, { search: 'team' }) as { items: unknown[] }
      expect(found.items).toEqual([{ id: media.id, filename: 'team.jpg', alt: '', width: 40, height: 30, url: media.url }])
      const missing = await call(listMediaWithoutAltTextTool, {}) as { total: number }
      expect(missing.total).toBe(1)
    })
  })

  describe('page drafts', () => {
    it('adds, updates, moves and removes blocks as new draft versions, never publishing', async () => {
      const page = await pageWithBlocks()
      const versionsBefore = (await listPageVersions(admin(), page.id, {})).total

      const added = await call(addBlockTool, { pageId: page.id, type: 'hero', props: { headline: 'New' }, position: { parentId: null, index: 1 } }) as { blockId: string, draftVersionId: string }
      let draft = await getPage(admin(), page.id)
      expect(draft.draft!.id).toBe(added.draftVersionId)
      expect(draft.draft!.content.nodes.map(node => node.id)).toEqual(['h1', added.blockId, 'h2'])
      expect(draft.draft!.authorId).toBe(ai.id)

      await call(updateBlockPropsTool, { pageId: page.id, blockId: 'h2', props: { headline: 'Changed' } })
      await call(moveBlockTool, { pageId: page.id, blockId: 'h2', position: { parentId: null, index: 0 } })
      await call(removeBlockFromDraftTool, { pageId: page.id, blockId: 'h1' })

      draft = await getPage(admin(), page.id)
      expect(blockView(draft.draft!.content).map(block => [block.id, block.props.headline])).toEqual([['h2', 'Changed'], [added.blockId, 'New']])
      expect((await listPageVersions(admin(), page.id, {})).total).toBe(versionsBefore + 4)
      // The live page is untouched and the page still exists.
      expect(draft.publishedVersionId).toBe(page.publishedVersionId)
      expect(draft.hasUnpublishedChanges).toBe(true)

      const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.actorId, ai.id))
      expect(audit).toHaveLength(4)
      expect(audit.every(row => row.via === 'mcp')).toBe(true)
    })

    it('reads and translates a page in another language, block by block (decision 0015)', async () => {
      await updateSettings(admin(), { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } })
      const page = await pageWithBlocks()
      const before = await call(getPageTool, { pageId: page.id, locale: 'en' }) as { content: NodeTree, untranslated: string[] }
      expect(blockView(before.content).map(block => block.props.headline)).toEqual(['One', 'Two'])
      expect(before.untranslated).toEqual(expect.arrayContaining(['content.0.props.headline', 'content.1.props.headline']))

      await call(translateBlockTool, { pageId: page.id, locale: 'en', blockId: 'h1', props: { headline: 'First' } })
      await call(translateBlockTool, { pageId: page.id, locale: 'en', blockId: 'h2', props: { headline: 'Second' } })
      const after = await call(getPageTool, { pageId: page.id, locale: 'en' }) as typeof before
      // The second translation kept the first; the default language is untouched.
      expect(blockView(after.content).map(block => block.props.headline)).toEqual(['First', 'Second'])
      expect(after.untranslated).not.toContain('content.0.props.headline')
      expect(blockView((await getPage(admin(), page.id)).draft!.content).map(block => block.props.headline)).toEqual(['One', 'Two'])

      await expect(call(translateBlockTool, { pageId: page.id, locale: 'nl', blockId: 'h1', props: { headline: 'x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call(translateBlockTool, { pageId: page.id, locale: 'en', blockId: 'nope', props: { headline: 'x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    })

    it('refuses a block edit on a draft that changed since get_page, when given its version', async () => {
      const page = await pageWithBlocks()
      const read = await call(getPageTool, { pageId: page.id }) as { draftVersionId: string }
      // A person saves in between.
      await saveDraft(admin(), page.id, { content: [], baseVersionId: read.draftVersionId })
      await expectError(call(updateBlockPropsTool, { pageId: page.id, blockId: 'h2', props: { headline: 'Late' }, baseVersionId: read.draftVersionId }), 'CONFLICT', /call get_page again/)
      const fresh = await call(getPageTool, { pageId: page.id }) as { draftVersionId: string }
      await call(addBlockTool, { pageId: page.id, type: 'hero', props: { headline: 'Now' }, position: { parentId: null, index: 0 }, baseVersionId: fresh.draftVersionId })
    })

    it('creates an unpublished page', async () => {
      const created = await call(createDraftPageTool, { title: 'Contact', slug: 'contact' }) as { pageId: string, status: string, draftVersionId: string }
      expect(created.status).toBe('draft')
      const page = await getPage(admin(), created.pageId)
      expect(page.publishedVersionId).toBeNull()
      expect(page.draft!.id).toBe(created.draftVersionId)
    })

    it('takes no more than blocks from the AI, and every change it makes shows in the comparison a review reads (decision 0058)', async () => {
      // A node tree holding an embed or a script: refused, nothing created.
      const embed = { version: 2, nodes: [{ id: 'x', type: 'embed', html: '<iframe src="https://evil.example"></iframe>' }] }
      await expectError(call(createDraftPageTool, { title: 'Evil', slug: 'evil', content: embed as never }), 'VALIDATION')
      await expectError(call(createDraftPageTool, { title: 'Evil', slug: 'evil-script', content: { version: 2, nodes: [{ id: 'x', type: 'element', tag: 'script' }] } as never }), 'VALIDATION')
      const bound = { version: 2, nodes: [{ id: 'x', type: 'component', component: 'hero', props: { headline: { kind: 'binding', expression: { type: 'path', root: 'visitor', keys: ['email'] } } } }] }
      await expectError(call(createDraftPageTool, { title: 'Evil', slug: 'evil-bound', content: bound as never }), 'VALIDATION')
      expect((await listPages(admin(), {})).items).toEqual([])

      // Text that looks like a script, deep in a block's prop: stored as text, and the comparison names the prop.
      const page = await pageWithBlocks()
      const before = (await getPage(admin(), page.id)).draft!
      await call(updateBlockPropsTool, { pageId: page.id, blockId: 'h2', props: { subheadline: '<script>alert(1)</script>' } })
      const after = (await getPage(admin(), page.id)).draft!
      expect(diffEntryData(pagesCollection.fields, before.data, after.data)).toEqual([
        { kind: 'blocks', path: ['content'], labels: ['Content'], changes: [{ kind: 'changed', block: expect.objectContaining({ id: 'h2' }), props: ['subheadline'], variant: false }] }
      ])
    })

    it('returns readable errors for impossible tree operations and invalid props, saving nothing', async () => {
      const page = await createPage(admin(), { title: 'Cols', slug: 'cols', content: [] })
      const added = await call(addBlockTool, { pageId: page.id, type: 'columns', position: { parentId: null, index: 0 } }) as { blockId: string }
      const { draft } = await getPage(admin(), page.id)
      const firstColumn = blockView(draft!.content)[0]!.children![0]!.id

      await expectError(call(removeBlockFromDraftTool, { pageId: page.id, blockId: firstColumn }), 'VALIDATION', /needs at least 2 blocks/)
      await expectError(call(moveBlockTool, { pageId: page.id, blockId: added.blockId, position: { parentId: firstColumn, index: 0 } }), 'VALIDATION', /cannot be moved into itself/)
      await expectError(call(updateBlockPropsTool, { pageId: page.id, blockId: 'missing', props: {} }), 'VALIDATION', /does not exist/)
      await expectError(call(addBlockTool, { pageId: page.id, type: 'no-such-block', position: { parentId: null, index: 0 } }), 'VALIDATION', /Unknown block type/)
      await expectError(call(addBlockTool, { pageId: page.id, type: 'hero', props: { headline: 42 }, position: { parentId: null, index: 0 } }), 'VALIDATION')

      expect((await getPage(admin(), page.id)).draft!.id).toBe(draft!.id)
    })

    it('sets alt text only', async () => {
      const media = await uploadMedia(admin(), { filename: 'team.jpg', claimedMime: 'image/jpeg', data: await photo() })
      // Extra keys are dropped by the tool's schema, so focal point and filename cannot be reached.
      const result = await call(setAltTextTool, { mediaId: media.id, alt: 'The team on the beach', ...{ focal: { x: 0.1, y: 0.1 }, filename: 'x.jpg' } })
      expect(result).toMatchObject({ id: media.id, alt: 'The team on the beach', filename: 'team.jpg' })
      expect((await getMedia(admin(), media.id)).focal).toBeNull()
    })

    it('leaves the alt text of images on the live site to a person', async () => {
      const media = await uploadMedia(admin(), { filename: 'sky.jpg', claimedMime: 'image/jpeg', data: await photo() })
      await updateMedia(admin(), media.id, { alt: 'The sky' })
      const block = hero('h9', 'Live')
      const page = await createPage(admin(), { title: 'Live', slug: 'live', content: [{ ...block, props: { ...block.props, image: { mediaId: media.id } } }] })
      await publishPage(admin(), page.id, {})
      // Published content uses it: the AI's change would go live without anyone publishing.
      await expectError(call(setAltTextTool, { mediaId: media.id, alt: 'Bikes at sunset' }), 'CONFLICT', /on the live site/)
      expect((await getMedia(admin(), media.id)).alt).toBe('The sky')
    })
  })

  describe('collections', () => {
    it('lists only collections with ai.read that the ai user may read', async () => {
      const list = await call(listCollectionsTool, {}) as { slug: string, canWrite: boolean, fields: { name: string, fields?: unknown[] }[] }[]
      expect(list.map(c => [c.slug, c.canWrite])).toEqual([['pages', true], ['navigation', false], ['posts', true]])
      expect(list[0]!.fields.find(field => field.name === 'seo')?.fields).toHaveLength(5)
    })

    it('reads and drafts entries of a collection with ai.read and ai.write, never touching the published version', async () => {
      const page = await pageWithBlocks()
      const list = await call(listEntriesTool, { collection: 'pages' }) as { total: number }
      expect(list.total).toBe(1)
      const entry = await call(getEntryTool, { collection: 'pages', id: page.id }) as { meta: { latestVersionId: string } }

      const saved = await call(updateDraftEntryTool, { collection: 'pages', id: page.id, data: { title: 'About us' }, baseVersionId: entry.meta.latestVersionId }) as { data: { title: string, slug: string }, meta: { publishedVersionId: string, hasUnpublishedChanges: boolean } }
      expect(saved.data).toMatchObject({ title: 'About us', slug: 'about' })
      expect(saved.meta.publishedVersionId).toBe(page.publishedVersionId)
      expect(saved.meta.hasUnpublishedChanges).toBe(true)
      // A save based on the version it replaced: someone (here: the AI itself) changed the entry since.
      await expectError(call(updateDraftEntryTool, { collection: 'pages', id: page.id, data: { title: 'Again' }, baseVersionId: entry.meta.latestVersionId }), 'CONFLICT')

      const created = await call(createDraftEntryTool, { collection: 'pages', data: { title: 'Jobs', slug: 'jobs', content: [] } }) as { id: string }
      expect((await getEntry(admin(), 'pages', created.id)).meta).toMatchObject({ status: 'draft', publishedVersionId: null })
    })

    it('reads and writes the text of an entry and the alt text of an image in another language (decision 0015)', async () => {
      await updateSettings(admin(), { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } })
      const created = await call(createDraftEntryTool, { collection: 'posts', data: { title: 'Nieuws', slug: 'nieuws' } }) as { id: string }
      const english = await call(getEntryTool, { collection: 'posts', id: created.id, locale: 'en' }) as { data: { title: string }, meta: { latestVersionId: string, missing: string[] } }
      expect(english.data.title).toBe('Nieuws')
      expect(english.meta.missing).toContain('title')
      await call(updateDraftEntryTool, { collection: 'posts', id: created.id, data: { title: 'News' }, baseVersionId: english.meta.latestVersionId, locale: 'en' })
      expect((await getEntry(admin(), 'posts', created.id, { locale: 'en' })).data.title).toBe('News')
      // The default language is untouched, and the slug that was not sent keeps falling back.
      expect((await getEntry(admin(), 'posts', created.id)).data.title).toBe('Nieuws')
      expect((await getEntry(admin(), 'posts', created.id, { locale: 'en' })).meta.missing).toContain('slug')

      const media = await uploadMedia(admin(), { filename: 'voorbeeld.jpg', claimedMime: 'image/jpeg', data: await photo() })
      await call(setAltTextTool, { mediaId: media.id, alt: 'The sky at dusk', locale: 'en' })
      expect((await getMedia(admin(), media.id)).translations).toEqual({ en: { alt: 'The sky at dusk' } })
      await updateSettings(admin(), { languages: { default: 'nl', others: [] } })
    })

    it('drafts posts, the built-in definition as shipped (never published by AI)', async () => {
      const created = await call(createDraftEntryTool, { collection: 'posts', data: { title: 'Nieuws', slug: 'nieuws' } }) as { id: string }
      expect((await getEntry(admin(), 'posts', created.id)).meta).toMatchObject({ status: 'draft', publishedVersionId: null })
      const listed = await call(listEntriesTool, { collection: 'posts' }) as { total: number }
      expect(listed.total).toBe(1)
    })

    it('refuses writes without ai.write and every tool without ai, even when the permission exists', async () => {
      const navigation = await call(getEntryTool, { collection: 'navigation', id: '1' }) as { meta: { latestVersionId: string | null } }
      await expectError(call(updateDraftEntryTool, { collection: 'navigation', id: '1', data: {}, baseVersionId: navigation.meta.latestVersionId }), 'FORBIDDEN', /not available to AI/)
      await expectError(call(getEntryTool, { collection: 'footer', id: '1' }), 'FORBIDDEN', /not available to AI/)
      await expectError(call(listEntriesTool, { collection: 'footer' }), 'FORBIDDEN', /not available to AI/)
      await expectError(call(getEntryTool, { collection: 'unknown', id: '1' }), 'NOT_FOUND')
    })
  })

  describe('over HTTP (handleMcpHttpRequest)', () => {
    let server: Server
    let url: string
    let contextFactory: () => ServiceContext
    let options: McpServerOptions
    let nextId = 1

    beforeEach(async () => {
      contextFactory = mcp
      options = {}
      // What the admin route does: parse the body, then hand the Node request and response to the MCP handler.
      server = createServer((req, res) => {
        let raw = ''
        req.on('data', (chunk: Buffer) => (raw += chunk.toString()))
        req.on('end', () => {
          void handleMcpHttpRequest(req, res, raw ? JSON.parse(raw) : undefined, () => contextFactory(), options)
        })
      })
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    })
    afterEach(async () => {
      await new Promise(resolve => server.close(resolve))
    })

    async function rpc(method: string, params: Record<string, unknown> = {}) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params })
      })
      expect(response.status).toBe(200)
      return await response.json() as { result?: Record<string, unknown>, error?: { code: number, message: string } }
    }
    const callTool = async (name: string, args: Record<string, unknown> = {}) =>
      (await rpc('tools/call', { name, arguments: args })).result as { isError?: boolean, content: { text: string }[] }

    it('initializes and lists exactly MCP_TOOLS (no resources, no prompts)', async () => {
      const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
      expect(init.result).toMatchObject({ serverInfo: { name: 'shade' }, capabilities: { tools: {} } })
      expect(init.result!.capabilities).not.toHaveProperty('resources')
      expect(init.result!.capabilities).not.toHaveProperty('prompts')

      const tools = (await rpc('tools/list')).result!.tools as { name: string, annotations: Record<string, boolean> }[]
      expect(tools.map(tool => tool.name)).toEqual(MCP_TOOLS.map(tool => tool.name))
      expect(tools.find(tool => tool.name === 'remove_block_from_draft')!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
      expect(tools.find(tool => tool.name === 'get_page')!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false })
      expect((await rpc('resources/list')).error).toBeDefined()
      expect((await rpc('prompts/list')).error).toBeDefined()
    })

    it('calls a tool and rejects unknown tools', async () => {
      await pageWithBlocks()
      const result = await callTool('list_pages')
      expect(result.isError).toBeFalsy()
      expect(JSON.parse(result.content[0]!.text)).toMatchObject({ total: 1, items: [{ slug: 'about' }] })

      for (const name of ['publish_page', 'delete_page']) {
        const response = await rpc('tools/call', { name, arguments: {} })
        // Either a JSON-RPC error or an error result, depending on the SDK version; never a success.
        expect(response.error ?? (response.result as { isError?: boolean }).isError, name).toBeTruthy()
      }
    })

    it('refuses every tool for non-ai actors, even admins, and outside MCP', async () => {
      contextFactory = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, 'mcp')
      expect((await callTool('list_pages')).content[0]!.text).toMatch(/^FORBIDDEN: .*only available to AI users/)
      contextFactory = () => context({ id: ai.id, role: 'ai', name: ai.name }, 'api')
      expect((await callTool('list_pages')).content[0]!.text).toMatch(/^FORBIDDEN: .*only be called over MCP/)
    })

    it('returns FORBIDDEN when the ai role lacks the action, and validation issues as text', async () => {
      // footer: the ai role may read but not update.
      const denied = await callTool('update_draft_entry', { collection: 'footer', id: '1', data: {}, baseVersionId: null })
      expect(denied.isError).toBe(true)
      expect(denied.content[0]!.text).toMatch(/^FORBIDDEN: .*collections\.footer\.update/)
      // Counted for the ai user, like a refusal over the API (decision 0054), and not an error for the log.
      await vi.waitFor(async () => expect(await test.db.select().from(tables.permissionRefusals)).toMatchObject([{ actorId: ai.id, count: 1, lastAction: 'collections.footer.update' }]))

      const page = await pageWithBlocks()
      const invalid = await callTool('add_block', { pageId: page.id, type: 'hero', props: { headline: 42 }, position: { parentId: null, index: 0 } })
      expect(invalid.isError).toBe(true)
      expect(invalid.content[0]!.text).toMatch(/^VALIDATION: /)
      expect((await getPage(admin(), page.id)).draft!.id).toBe(page.latestVersionId)
      expect(await test.db.select().from(tables.errorLog)).toEqual([])
    })

    it('records a tool that fails inside in the error log, and tells the model only "Internal error"', async () => {
      const failing = vi.spyOn(console, 'error').mockImplementation(() => {})
      options = { tools: [...MCP_TOOLS, defineTool({
        name: 'explode',
        description: 'test',
        action: 'site.read',
        readOnly: true,
        input: z.object({}),
        handler: async () => {
          throw new TypeError('Cannot read properties of undefined (reading "blocks")')
        }
      }) as McpToolSpec] }
      const result = await callTool('explode')
      expect(result).toMatchObject({ isError: true, content: [{ text: 'Internal error' }] })
      await vi.waitFor(async () => expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'api', scope: 'mcp:explode', name: 'TypeError', message: 'Cannot read properties of undefined (reading "blocks")' }]))
      expect(await test.db.select().from(tables.permissionRefusals)).toEqual([])
      failing.mockRestore()
    })
  })
})

// The token checks of the HTTP route are tested with the admin app: apps/api/src/http/middleware/auth.test.ts.
