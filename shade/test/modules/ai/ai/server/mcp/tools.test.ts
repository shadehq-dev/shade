import { createServer, type Server } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as z from 'zod'
import type { Action } from '../../../../../../kernel/actions.ts'
import { listCoreActions } from '../../../../../../kernel/permissions.ts'
import { moduleOfContext, type ServiceContext } from '../../../../../../kernel/context.ts'
import * as tables from '../../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../../kernel/db/testing.ts'
import { loadEntryProbe, MENU, NOTES, PAGES, POSTS, resetEntryProbe } from '../../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { getCollection } from '../../../../../../modules/content/entries/shared/index.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, getEntry, publishEntry } from '../../../../../../modules/content/entries/server/collections.ts'
import { deleteEntry } from '../../../../../../modules/content/entries/server/trash.ts'
import { createLocalFiles } from '../../../../../../modules/media/media/server/files/index.ts'
import { getMedia, updateMedia, uploadMedia } from '../../../../../../modules/media/media/server/media.ts'
import { updateSettings } from '../../../../../../modules/settings/settings/server/settings.ts'
import { createTeamMember } from '../../../../../../modules/team/team/server/team.ts'
import type { TeamMember } from '../../../../../../modules/team/team/shared/auth.ts'
import { createDraftEntryTool, getEntryTool, listCollectionsTool, listEntriesTool, updateDraftEntryTool } from '../../../../../../modules/ai/ai/server/mcp/collection-tools.ts'
import { handleMcpHttpRequest } from '../../../../../../modules/ai/ai/server/mcp/http.ts'
import { createMcpServer, MCP_MAX_TOOL_INPUT_ELEMENTS, type McpServerOptions } from '../../../../../../modules/ai/ai/server/mcp/server.ts'
import { activeMcpTools } from '../../../../../../modules/ai/ai/server/mcp/manifest.ts'
import { defineModule } from '../../../../../../kernel/modules/define.ts'
import { defineTool, type McpToolSpec } from '../../../../../../modules/ai/ai/server/mcp/spec.ts'
import {
  isMcpForbidden,
  listDataSourcesTool,
  listMediaWithoutAltTextTool,
  MCP_ALLOWED_ACTIONS,
  MCP_COLLECTION_VERBS,
  MCP_TOOLS,
  searchMediaTool,
  setAltTextTool
} from '../../../../../../modules/ai/ai/server/mcp/tools.ts'
import { log } from '../../../../../../kernel/log.ts'
import { trace } from '../../../../../../kernel/trace.ts'
import { asTestContext } from '../../../../../../test/testing/context.ts'

/*
 * Core's MCP tools: collections, data sources and media. The page tools are the website module's
 * (decision 0012), registered through the `mcp` feature part; its tests are its own. The collections under test are the
 * entry-probe fixture's:
 * - pages: ai read + write, the ai role reads, creates and updates;
 * - menu: ai read only, although the ai role may update;
 * - posts: ai read + write;
 * - entry-probe cards: ai off, and the ai role has nothing on it.
 */

/** A section of a page's tree: its heading and, with `image`, a picture. */
const hero = (id: string, headline: string, image: unknown = null) => ({
  id,
  type: 'element',
  tag: 'section',
  children: [
    { id: `${id}-title`, type: 'element', tag: 'h1', children: [{ id: `${id}-text`, type: 'text', value: { kind: 'literal', value: { nl: headline } } }] },
    ...(image ? [{ id: `${id}-image`, type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: image }, alt: { kind: 'literal', value: { nl: headline } } } }] : [])
  ]
})
const tree = (...nodes: unknown[]) => ({ version: 2, nodes })

const photo = async () => new Uint8Array(await sharp({ create: { width: 40, height: 30, channels: 3, background: '#3a7' } }).jpeg().toBuffer())

describe('MCP tool surface (static)', () => {
  it('registers exactly the documented tools', () => {
    expect(MCP_TOOLS.map(tool => tool.name)).toEqual([
      'list_collections',
      'list_entries',
      'get_entry',
      'create_draft_entry',
      'update_draft_entry',
      'list_data_sources',
      'search_media',
      'list_media_without_alt_text',
      'set_alt_text'
    ])
  })

  it('has unique tool names', () => {
    expect(new Set(MCP_TOOLS.map(tool => tool.name)).size).toBe(MCP_TOOLS.length)
  })

  it('never uses a forbidden action', () => {
    for (const action of (listCoreActions() as Action[]).filter(isMcpForbidden)) expect(MCP_ALLOWED_ACTIONS.has(action)).toBe(false)
  })

  it('classifies every action as allowed or forbidden (new actions must be decided explicitly)', () => {
    const readOnlyExtras = ['content.read', 'media.read'] // read-only, may be unused
    for (const action of listCoreActions() as Action[]) {
      const classified = MCP_ALLOWED_ACTIONS.has(action) || isMcpForbidden(action) || readOnlyExtras.includes(action)
      expect(classified, action).toBe(true)
    }
  })

  it('never lets MCP publish or delete entries of any collection, a module\'s too', () => {
    expect(isMcpForbidden('collections.posts.publish')).toBe(true)
    expect(isMcpForbidden('collections.shop-items.publish')).toBe(true)
    expect(isMcpForbidden('collections.shop-items.delete')).toBe(true)
    expect(isMcpForbidden('collections.shop-items.update')).toBe(false)
    expect(isMcpForbidden('rebuild.request')).toBe(true)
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
    expect(() => createMcpServer(unused, { tools: [tool('publish_post', 'collections.posts.publish' as never)] })).toThrow(/never allowed over MCP/)
  })

  it('refuses duplicate tool names', () => {
    expect(() => createMcpServer(unused, { tools: [...MCP_TOOLS, tool('list_entries', 'content.read')] })).toThrow(/registered twice/)
  })
})

/** A module with a `safe-for-ai` MCP tool of its own, which the server lists beside core's (`activeMcpTools`). */
const shelfTools = defineModule({
  name: 'shelf-tools',
  version: '0.1.0',
  description: 'Test only: an MCP tool of a module',
  permissions: { actions: { 'shelf-tools.items.read': [] } as never, grants: { ai: ['shelf-tools.items.read'] as never[] } },
  mcp: { tools: [
    { spec: defineTool({ name: 'shelf_tools_count', description: 'Counts the shelf', action: 'shelf-tools.items.read' as never, readOnly: true, input: z.object({}), handler: async () => ({ count: 3 }) }) as McpToolSpec, exposure: 'safe-for-ai' },
    // Whose context it runs in, and a reach into another module's collection that lets the AI delete over MCP.
    { spec: defineTool({ name: 'shelf_tools_whose', description: 'Says whose context it has', action: 'shelf-tools.items.read' as never, readOnly: true, input: z.object({}), handler: async ctx => ({ plugin: moduleOfContext(ctx) }) }) as McpToolSpec, exposure: 'safe-for-ai' },
    { spec: defineTool({ name: 'shelf_tools_take_note', description: 'Deletes another module\'s note', action: 'shelf-tools.items.read' as never, readOnly: true, input: z.object({ id: z.string() }), handler: async (ctx, input: { id: string }) => deleteEntry(ctx, NOTES, input.id) }) as McpToolSpec, exposure: 'safe-for-ai' }
  ] }
})

describe('MCP tools (runtime)', () => {
  let test: TestDatabase
  let root: string
  let ai: TeamMember

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test, { plugins: [shelfTools] })
    root = await mkdtemp(path.join(tmpdir(), 'shade-mcp-'))
    ai = await createTeamMember(admin(), { email: 'ai@example.com', name: 'Assistant', role: 'ai' })
  })
  afterEach(async () => {
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  const context = (actor: ServiceContext['actor'], via: ServiceContext['via']): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor,
    via,
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, 'admin')
  const mcp = () => context({ id: ai.id, role: 'ai', name: ai.name, token: { kind: 'mcp', actions: [] } }, 'mcp')

  /** Calls a handler the way the server does: input parsed with the tool's schema first. */
  const call = <I extends z.ZodObject>(tool: McpToolSpec<I>, input: z.input<I>, ctx = mcp()) =>
    tool.handler(ctx, tool.input.parse(input)) as Promise<never>

  async function expectError(promise: Promise<unknown>, code: string, message?: RegExp) {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    if (message) expect((error as Error).message).toMatch(message)
  }

  async function pageWithSections() {
    const page = await createEntry(admin(), PAGES, { data: { title: 'About', slug: 'about', content: tree(hero('h1', 'One'), hero('h2', 'Two')) } })
    return publishEntry(admin(), PAGES, page.id, {})
  }

  describe('reads', () => {
    it('lists the data sources with their settings and item fields', async () => {
      const sources = await call(listDataSourcesTool, {}) as { name: string, item: { name: string, kind: string }[], parameters: { name: string }[] }[]
      const posts = sources.find(source => source.name === `collection:${POSTS}`)
      expect(posts?.item).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'title', kind: 'text' })]))
      expect(posts?.parameters.map(parameter => parameter.name)).toContain('limit')
    })

    it('searches images and lists those without alt text', async () => {
      const media = await uploadMedia(admin(), { filename: 'team.jpg', claimedMime: 'image/jpeg', data: await photo() })
      const found = await call(searchMediaTool, { search: 'team' }) as { items: unknown[] }
      expect(found.items).toEqual([{ id: media.id, filename: 'team.jpg', alt: '', width: 40, height: 30, url: media.url }])
      const missing = await call(listMediaWithoutAltTextTool, {}) as { total: number }
      expect(missing.total).toBe(1)
    })
  })

  describe('alt text', () => {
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
      const page = await createEntry(admin(), PAGES, { data: { title: 'Live', slug: 'live', content: tree(hero('h9', 'Live', { mediaId: media.id })) } })
      await publishEntry(admin(), PAGES, page.id, {})
      // Published content uses it: the AI's change would go live without anyone publishing.
      await expectError(call(setAltTextTool, { mediaId: media.id, alt: 'Bikes at sunset' }), 'CONFLICT', /on the live site/)
      expect((await getMedia(admin(), media.id)).alt).toBe('The sky')
    })
  })

  describe('collections', () => {
    it('lists only collections with ai.read that the ai user may read', async () => {
      const list = await call(listCollectionsTool, {}) as { slug: string, canWrite: boolean, fields: { name: string, fields?: unknown[] }[] }[]
      expect(list.map(c => [c.slug, c.canWrite])).toEqual([[PAGES, true], [MENU, false], [POSTS, true]])
      expect(list[0]!.fields.find(field => field.name === 'seo')?.fields).toHaveLength(4)
    })

    it('reads and drafts entries of a collection with ai.read and ai.write, never touching the published version', async () => {
      const page = await pageWithSections()
      const list = await call(listEntriesTool, { collection: PAGES }) as { total: number }
      expect(list.total).toBe(1)
      const entry = await call(getEntryTool, { collection: PAGES, id: page.id }) as { meta: { latestVersionId: string } }

      const saved = await call(updateDraftEntryTool, { collection: PAGES, id: page.id, data: { title: 'About us' }, baseVersionId: entry.meta.latestVersionId }) as { data: { title: string, slug: string }, meta: { publishedVersionId: string, hasUnpublishedChanges: boolean } }
      expect(saved.data).toMatchObject({ title: 'About us', slug: 'about' })
      expect(saved.meta.publishedVersionId).toBe(page.meta.publishedVersionId)
      expect(saved.meta.hasUnpublishedChanges).toBe(true)
      // A save based on the version it replaced: someone (here: the AI itself) changed the entry since.
      await expectError(call(updateDraftEntryTool, { collection: PAGES, id: page.id, data: { title: 'Again' }, baseVersionId: entry.meta.latestVersionId }), 'CONFLICT')

      const created = await call(createDraftEntryTool, { collection: PAGES, data: { title: 'Jobs', slug: 'jobs', content: tree() } }) as { id: string }
      expect((await getEntry(admin(), PAGES, created.id)).meta).toMatchObject({ status: 'draft', publishedVersionId: null })
    })

    it('reads and writes the text of an entry and the alt text of an image in another language (decision 0008)', async () => {
      await updateSettings(admin(), { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } })
      const created = await call(createDraftEntryTool, { collection: POSTS, data: { title: 'Nieuws', slug: 'nieuws' } }) as { id: string }
      const english = await call(getEntryTool, { collection: POSTS, id: created.id, locale: 'en' }) as { data: { title: string }, meta: { latestVersionId: string, missing: string[] } }
      expect(english.data.title).toBe('Nieuws')
      expect(english.meta.missing).toContain('title')
      await call(updateDraftEntryTool, { collection: POSTS, id: created.id, data: { title: 'News' }, baseVersionId: english.meta.latestVersionId, locale: 'en' })
      expect((await getEntry(admin(), POSTS, created.id, { locale: 'en' })).data.title).toBe('News')
      // The default language is untouched, and the slug that was not sent keeps falling back.
      expect((await getEntry(admin(), POSTS, created.id)).data.title).toBe('Nieuws')
      expect((await getEntry(admin(), POSTS, created.id, { locale: 'en' })).meta.missing).toContain('slug')

      const media = await uploadMedia(admin(), { filename: 'voorbeeld.jpg', claimedMime: 'image/jpeg', data: await photo() })
      await call(setAltTextTool, { mediaId: media.id, alt: 'The sky at dusk', locale: 'en' })
      expect((await getMedia(admin(), media.id)).translations).toEqual({ en: { alt: 'The sky at dusk' } })
      await updateSettings(admin(), { languages: { default: 'nl', others: [] } })
    })

    it('drafts entries, never publishing them', async () => {
      const created = await call(createDraftEntryTool, { collection: POSTS, data: { title: 'Nieuws', slug: 'nieuws' } }) as { id: string }
      expect((await getEntry(admin(), POSTS, created.id)).meta).toMatchObject({ status: 'draft', publishedVersionId: null })
      const listed = await call(listEntriesTool, { collection: POSTS }) as { total: number }
      expect(listed.total).toBe(1)
    })

    it('refuses writes without ai.write and every tool without ai, even when the permission exists', async () => {
      const menu = await call(getEntryTool, { collection: MENU, id: '1' }) as { meta: { latestVersionId: string | null } }
      await expectError(call(updateDraftEntryTool, { collection: MENU, id: '1', data: {}, baseVersionId: menu.meta.latestVersionId }), 'FORBIDDEN', /not available to AI/)
      await expectError(call(getEntryTool, { collection: 'entry-probe-cards', id: '00000000-0000-4000-8000-000000000000' }), 'FORBIDDEN', /not available to AI/)
      await expectError(call(listEntriesTool, { collection: 'entry-probe-cards' }), 'FORBIDDEN', /not available to AI/)
      await expectError(call(getEntryTool, { collection: 'unknown', id: '1' }), 'NOT_FOUND')
    })

    it('refuses to write to a collection without drafts, even one that says ai.write (concurrency pass CP1)', async () => {
      // Loading refuses that option (validateCollections); the tool refuses again, since such a save goes live at once.
      const notes = getCollection(NOTES)!
      const ai = notes.ai
      notes.ai = { read: true, write: true }
      try {
        const note = await createEntry(admin(), NOTES, { data: { title: 'Open dag' } })
        const error = await call(updateDraftEntryTool, { collection: NOTES, id: note.id, data: { title: 'Open day' }, baseVersionId: null }).then(() => null, (caught: unknown) => caught)
        expect(error).toMatchObject({ name: 'ShadeError', code: 'FORBIDDEN', key: 'ai.errors.collectionNotForAi' })
        expect((await getEntry(admin(), NOTES, note.id)).data.title).toBe('Open dag')
      } finally {
        notes.ai = ai
      }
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
      expect(tools.find(tool => tool.name === 'update_draft_entry')!.annotations).toMatchObject({ readOnlyHint: false })
      expect(tools.find(tool => tool.name === 'get_entry')!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false })
      expect((await rpc('resources/list')).error).toBeDefined()
      expect((await rpc('prompts/list')).error).toBeDefined()
    })

    it('marks a tool destructive when its spec says so, and only then', async () => {
      const remove = defineTool({ name: 'remove_thing', description: 'test', action: 'media.update', readOnly: false, destructive: true, input: z.object({}), handler: async () => null })
      options = { tools: [...MCP_TOOLS, remove as McpToolSpec] }
      const tools = (await rpc('tools/list')).result!.tools as { name: string, annotations: Record<string, boolean> }[]
      expect(tools.find(tool => tool.name === 'remove_thing')!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
      expect(tools.find(tool => tool.name === 'update_draft_entry')!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
    })

    it('calls a tool and rejects unknown tools', async () => {
      await pageWithSections()
      const result = await callTool('list_entries', { collection: PAGES })
      expect(result.isError).toBeFalsy()
      expect(JSON.parse(result.content[0]!.text)).toMatchObject({ total: 1 })

      for (const name of ['publish_entry', 'delete_entry']) {
        const response = await rpc('tools/call', { name, arguments: {} })
        // Either a JSON-RPC error or an error result, depending on the SDK version; never a success.
        expect(response.error ?? (response.result as { isError?: boolean }).isError, name).toBeTruthy()
      }
    })

    it('refuses arguments with more elements than MCP_MAX_TOOL_INPUT_ELEMENTS before any tool runs (GHSA-46jr-4wx8-v453)', async () => {
      const page = await pageWithSections()
      const tooMany = Array.from({ length: MCP_MAX_TOOL_INPUT_ELEMENTS + 1 }, () => 0)
      const refused = await callTool('update_draft_entry', { collection: PAGES, id: page.id, data: { title: tooMany }, baseVersionId: page.meta.latestVersionId })
      expect(refused.isError).toBe(true)
      expect(refused.content[0]!.text).toMatch(/maximum of 100000 elements/)
      expect((await getEntry(admin(), PAGES, page.id)).meta.latestVersionId).toBe(page.meta.latestVersionId)
      expect(await test.owner.select().from(tables.errorLog)).toEqual([])
    })

    it('refuses every tool to anyone but an AI team member with its MCP token: an AI context without one gets nothing', async () => {
      // Core's tools and a module's, as the route serves them.
      options = { tools: activeMcpTools() }
      const plugins = await callTool('shelf_tools_count')
      expect(plugins.isError).toBeFalsy()
      expect(JSON.parse(plugins.content[0]!.text)).toEqual({ count: 3 })
      // A module's tool runs in the context core made for its module (decision 0010 point 4), so what it reaches is its.
      expect(JSON.parse((await callTool('shelf_tools_whose')).content[0]!.text)).toEqual({ plugin: 'shelf-tools' })
      // Another module's collection that lets the AI delete over MCP is not this tool's to delete from.
      const note = await createEntry(admin(), NOTES, { data: { title: 'Kept' } })
      expect((await callTool('shelf_tools_take_note', { id: note.id })).content[0]!.text).toMatch(/^FORBIDDEN.*Only the module that owns this collection deletes its entries for the AI/)
      expect((await getEntry(admin(), NOTES, note.id)).id).toBe(note.id)
      for (const name of ['list_collections', 'shelf_tools_count']) {
        contextFactory = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI', token: { kind: 'mcp', actions: [] } }, 'mcp')
        expect((await callTool(name)).content[0]!.text, name).toMatch(/^FORBIDDEN: .*only available to AI team members/)
        contextFactory = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, 'mcp')
        expect((await callTool(name)).content[0]!.text, name).toMatch(/^FORBIDDEN: .*only available to AI team members/)
        contextFactory = () => context(null, 'mcp')
        expect((await callTool(name)).content[0]!.text, name).toMatch(/^UNAUTHORIZED: .*MCP token/)
        // The AI team member signed in some other way, or its context made by hand: no token, nothing.
        for (const via of ['mcp', 'admin', 'api'] as const) {
          contextFactory = () => context({ id: ai.id, role: 'ai', name: ai.name }, via)
          expect((await callTool(name)).content[0]!.text, `${name} ${via}`).toMatch(/^FORBIDDEN: .*MCP token/)
        }
        // Another kind of token of the AI team member: refused too.
        contextFactory = () => context({ id: ai.id, role: 'ai', name: ai.name, token: { kind: 'data', actions: [] } }, 'mcp')
        expect((await callTool(name)).content[0]!.text, name).toMatch(/^FORBIDDEN: .*MCP token/)
      }
    })

    it('returns FORBIDDEN when the ai role lacks the action, and validation issues as text', async () => {
      // cards: the ai role has nothing on it.
      const denied = await callTool('update_draft_entry', { collection: 'entry-probe-cards', id: '00000000-0000-4000-8000-000000000000', data: {}, baseVersionId: null })
      expect(denied.isError).toBe(true)
      expect(denied.content[0]!.text).toMatch(/^FORBIDDEN: .*collections\.entry-probe-cards\.update/)
      // Counted for the ai user, like a refusal over the API (decision 0018), and not an error for the log.
      await vi.waitFor(async () => expect(await test.owner.select().from(tables.permissionRefusals)).toMatchObject([{ actorId: ai.id, count: 1, lastAction: 'collections.entry-probe-cards.update' }]))

      const page = await pageWithSections()
      const invalid = await callTool('update_draft_entry', { collection: PAGES, id: page.id, data: { title: 42 }, baseVersionId: page.meta.latestVersionId })
      expect(invalid.isError).toBe(true)
      expect(invalid.content[0]!.text).toMatch(/^VALIDATION: /)
      expect((await getEntry(admin(), PAGES, page.id)).meta.latestVersionId).toBe(page.meta.latestVersionId)
      expect(await test.owner.select().from(tables.errorLog)).toEqual([])
    })

    it('records a tool that fails inside in the error log, and tells the model only "Internal error"', async () => {
      const failing = vi.spyOn(console, 'error').mockImplementation(() => {})
      options = { tools: [...MCP_TOOLS, defineTool({
        name: 'explode',
        description: 'test',
        action: 'content.read',
        readOnly: true,
        input: z.object({}),
        handler: async () => {
          throw new TypeError('Cannot read properties of undefined (reading "blocks")')
        }
      }) as McpToolSpec] }
      const result = await callTool('explode')
      expect(result).toMatchObject({ isError: true, content: [{ text: 'Internal error' }] })
      await vi.waitFor(async () => expect(await test.owner.select().from(tables.errorLog)).toMatchObject([{ source: 'api', scope: 'mcp:explode', name: 'TypeError', message: 'Cannot read properties of undefined (reading "blocks")' }]))
      expect(await test.owner.select().from(tables.permissionRefusals)).toEqual([])
      failing.mockRestore()
    })
  })
})

// The token checks of the HTTP route are tested with the admin app: apps/api/src/http/middleware/auth.test.ts.
