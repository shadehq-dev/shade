import '../../../blocks'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../kernel/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing'
import { noopHooks } from '../../../kernel/hooks'
import { loadEntryProbe, PAGES, probePosts, resetEntryProbe, SECTIONS } from '../../../kernel/plugins/fixtures/entry-probe/testing'
import { setPluginSwitch } from '../../../kernel/plugins/switch'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createEntry, getPublicEntry, publishEntry, saveEntry } from '../../entries/server/collections'
import { createLocalFiles } from '../../media/server/files'
import type { FieldDescriptor } from '../../../fields'
import type { NodeTree, TreeNode } from '@shadestack/tree'
import { ShadeError } from '../../../kernel/errors'
import { sourceItemType, sourceItemValue } from '../shared/types'
import { clearDataSources, dataBlockIssues, dataSourceShape, eachSourceIssues, filterWhere, listDataSources, registerDataSource, resolveDataSource, treeTypes, type Filter } from './sources'

describe.skipIf(!TEST_DATABASE_URL)('data sources', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterEach(async () => {
    clearDataSources()
    setPluginSwitch([], [])
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    files: createLocalFiles({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  async function published(title: string, slug: string, english?: string, noindex = false) {
    const page = await createEntry(admin(), PAGES, { data: { title, slug, content: [], ...(noindex ? { seo: { noindex: true } } : {}) } })
    let latest = page.meta.latestVersionId
    if (english) latest = (await saveEntry(admin(), PAGES, page.id, { data: { title: english }, baseVersionId: latest, locale: 'en' })).meta.latestVersionId
    await publishEntry(admin(), PAGES, page.id, { versionId: latest! })
    return page
  }

  it('offers a source per public collection, with settings and item fields', async () => {
    const sources = await listDataSources(admin())
    const pages = sources.find(source => source.name === 'collection:entry-probe-pages')!
    // Order, number, then a filter per choice, yes/no, date and single relation field (here one, in a group).
    expect(pages.parameters.map(field => field.name)).toEqual(['sort', 'limit', 'filterSeoNoindex'])
    expect(pages.parameters[2]).toMatchObject({ kind: 'select', defaultValue: '*', options: [{ value: '*' }, { value: 'yes' }, { value: 'no' }] })
    expect(pages.item.map(field => field.name)).toContain('title')
    // Singletons (a menu) are not lists.
    expect(sources.some(source => source.name === 'collection:entry-probe-menu')).toBe(false)
    expect('resolve' in pages).toBe(false)
  })

  it('resolves published items with validated, capped settings, in a language', async () => {
    await published('Over ons', 'over-ons', 'About us')
    await published('Contact', 'contact')
    await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept', content: [] } })

    const items = await resolveDataSource(admin(), 'collection:entry-probe-pages', { sort: 'title', limit: 10 })
    expect(items.map(item => item.data.title)).toEqual(['Contact', 'Over ons'])
    expect((await resolveDataSource(admin(), 'collection:entry-probe-pages', { sort: 'title', limit: 1 })).map(item => item.data.title)).toEqual(['Contact'])
    expect((await resolveDataSource(admin(), 'collection:entry-probe-pages', { sort: 'title' }, { locale: 'en' })).map(item => item.data.title)).toEqual(['Contact', 'About us'])
    // Defaults fill missing settings.
    expect(await resolveDataSource(admin(), 'collection:entry-probe-pages', {})).toHaveLength(2)

    await expect(resolveDataSource(admin(), 'collection:entry-probe-pages', { limit: 500 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(resolveDataSource(admin(), 'collection:entry-probe-pages', { sort: 'password' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(resolveDataSource(admin(), 'collection:nope', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(resolveDataSource(admin(), 'collection:entry-probe-menu', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('filters items by the settings editors choose', async () => {
    await published('Over ons', 'over-ons')
    await published('Bedankt', 'bedankt', undefined, true)

    const titles = async (filter: string) => (await resolveDataSource(admin(), 'collection:entry-probe-pages', { sort: 'title', filterSeoNoindex: filter })).map(item => item.data.title)
    expect(await titles('*')).toEqual(['Bedankt', 'Over ons'])
    expect(await titles('yes')).toEqual(['Bedankt'])
    expect(await titles('no')).toEqual(['Over ons'])
    await expect(resolveDataSource(admin(), 'collection:entry-probe-pages', { filterSeoNoindex: 'maybe' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('turns filter settings into conditions', () => {
    const field = (descriptor: Record<string, unknown>) => descriptor as unknown as FieldDescriptor
    const filters: Filter[] = [
      { name: 'filterLevel', path: 'level', label: 'Level', field: field({ kind: 'select', name: 'level', options: [] }) },
      { name: 'filterStarts', path: 'starts', label: 'Starts', field: field({ kind: 'date', name: 'starts' }) },
      { name: 'filterAt', path: 'at', label: 'At', field: field({ kind: 'date', name: 'at', time: true }) },
      { name: 'filterCategory', path: 'category', label: 'Category', field: field({ kind: 'relation', name: 'category', to: 'categories' }) }
    ]
    const now = new Date('2026-10-09T12:00:00Z')
    expect(filterWhere(filters, { filterLevel: '*', filterStarts: '*', filterCategory: null }, now)).toEqual({})
    expect(filterWhere(filters, { filterLevel: 'senior', filterStarts: 'upcoming', filterAt: 'past', filterCategory: 'c0ffee00-0000-4000-8000-000000000000' }, now)).toEqual({
      level: { eq: 'senior' },
      starts: { gte: '2026-10-09' },
      at: { lt: '2026-10-09T12:00:00.000Z' },
      category: { eq: 'c0ffee00-0000-4000-8000-000000000000' }
    })
  })

  it('tells the site how to show item fields, and checks the fields a block shows', async () => {
    const shape = await dataSourceShape(admin(), 'collection:entry-probe-pages')
    expect(shape.find(field => field.name === 'title')).toEqual({ name: 'title', kind: 'text', label: 'Title' })

    const cards = (show: { field: string, label: string }[]) => [{ id: 'c', type: 'cards', variant: 'cards', props: { source: 'collection:entry-probe-pages', parameters: {}, show, columns: '3', empty: '' } }]
    expect(dataBlockIssues(cards([{ field: 'title', label: '' }]), 'content')).toEqual([])
    expect(dataBlockIssues(cards([{ field: 'title', label: '' }, { field: 'price', label: 'Prijs' }]), 'content')).toEqual([
      { path: 'content.0.props.show.1.field', message: 'Cards: items of "collection:entry-probe-pages" have no field "price"' }
    ])
  })

  it('checks the loops of a node tree over its data sources: Each nodes (decision 0014)', () => {
    const each = (id: string, source: string, parameters?: Record<string, unknown>): TreeNode => ({
      id,
      type: 'each',
      source: { kind: 'literal', value: { source, ...(parameters ? { parameters: parameters as never } : {}) } },
      item: 'post',
      key: { type: 'path', root: 'post', keys: ['id'] } as never,
      children: []
    })
    const tree = (...nodes: TreeNode[]): NodeTree => ({ version: 2, nodes })
    expect(eachSourceIssues(tree(each('a', 'collection:entry-probe-posts', { sort: '-publishedAt', limit: 6 })), 'content')).toEqual([])
    expect(eachSourceIssues(tree(each('b', 'collection:nope')), 'content')).toEqual([{ path: 'content.nodes.0.source.value.source', message: 'The data source "collection:nope" does not exist' }])
    // Inside another node too, with the source's own settings checked.
    const nested: TreeNode = { id: 'el', type: 'element', tag: 'section', children: [each('c', 'collection:entry-probe-posts', { limit: 500 })] }
    expect(eachSourceIssues(tree(nested), 'content')).toEqual([{ path: 'content.nodes.0.children.0.source.value.parameters.limit', message: expect.stringMatching(/^Posts: /) }])
    // A loop over a binding is the expression checker's, not the sources'.
    const bound: TreeNode = { ...each('d', 'collection:entry-probe-posts'), source: { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['items'] } } } as TreeNode
    expect(eachSourceIssues(tree(bound), 'content')).toEqual([])
    // A component instance's source property, written in the tree (editor plan C5).
    const instance = (parameters: Record<string, unknown>): TreeNode => ({ id: 'f', type: 'component', component: 'feed', props: { feed: { kind: 'literal', value: { source: 'collection:entry-probe-posts', parameters } as never }, title: { kind: 'literal', value: { nl: 'Nieuws' } } } })
    expect(eachSourceIssues(tree(instance({ limit: 6 })), 'content')).toEqual([])
    expect(eachSourceIssues(tree(instance({ limit: 500 })), 'content')).toEqual([{ path: 'content.nodes.0.props.feed.value.parameters.limit', message: expect.stringMatching(/^Posts: /) }])
  })

  it('types what a tree field\'s bindings read: the entry\'s own fields, the site and each source\'s items (editor plan C4)', async () => {
    const path = (root: string, ...keys: string[]) => ({ kind: 'binding', expression: { type: 'path', root, keys } })
    const text = (id: string, value: unknown) => ({ id, type: 'text', value })
    const posts = {
      id: 'posts',
      type: 'each',
      source: { kind: 'literal', value: { source: 'collection:entry-probe-posts', parameters: { limit: 3 } } },
      item: 'post',
      key: { type: 'path', root: 'post', keys: ['id'] },
      children: [{ id: 'card', type: 'element', tag: 'article', children: [
        { id: 'post-title', type: 'element', tag: 'h3', children: [text('post-title-text', path('post', 'title'))] },
        { id: 'post-link', type: 'element', tag: 'a', attributes: { href: path('post', 'path') }, children: [text('post-link-text', { kind: 'literal', value: { nl: 'Lees' } })] }
      ] }],
      empty: [text('none', { kind: 'literal', value: { nl: 'Nog niets' } })]
    }
    const tree = {
      version: 2,
      nodes: [
        { id: 'heading', type: 'element', tag: 'h2', children: [text('heading-text', path('entry', 'title'))] },
        { id: 'named', type: 'if', condition: { kind: 'binding', expression: { type: 'binary', operator: '!=', left: { type: 'path', root: 'site', keys: ['name'] }, right: { type: 'literal', value: '' } } }, then: [text('site', path('site', 'name'))] },
        posts
      ]
    }
    const created = await createEntry(admin(), SECTIONS, { data: { title: 'Nieuws', body: tree } })
    await publishEntry(admin(), SECTIONS, created.id, {})
    expect((await getPublicEntry(admin(), SECTIONS, created.id)).data.body).toEqual(tree)

    const refused = async (nodes: unknown[]) => {
      try {
        await createEntry(admin(), SECTIONS, { data: { title: 'Fout', body: { version: 2, nodes } } })
      } catch (error) {
        expect(error).toBeInstanceOf(ShadeError)
        return ((error as ShadeError).issues ?? []).map(issue => `${issue.path}: ${issue.message}`)
      }
      throw new Error('saved')
    }
    // A field the entry doesn't have, the visitor outside a server island, a source that doesn't exist or refuses its
    // parameters, and a field its items don't have.
    expect(await refused([text('a', path('entry', 'price'))])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.value/)])
    expect(await refused([text('b', path('visitor', 'name'))])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.value/)])
    expect(await refused([{ ...posts, source: { kind: 'literal', value: { source: 'collection:nope' } } }])).not.toEqual([])
    expect(await refused([{ ...posts, source: { kind: 'literal', value: { source: 'collection:entry-probe-posts', parameters: { limit: 500 } } } }])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.source\.value\.parameters\.limit: Posts: /)])
    expect(await refused([{ ...posts, children: [text('price', path('post', 'price'))] }])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.children\.0\.value/)])

    // The types: what may be empty may be nothing; an item has its id and its own page's path.
    const types = treeTypes(probePosts.fields)
    expect(types.entry!.fields).toMatchObject({ title: { kind: 'text' }, date: { kind: 'optional', type: { kind: 'date' } }, image: { kind: 'optional', type: { kind: 'image' } }, body: { kind: 'optional', type: { kind: 'richtext' } } })
    expect(types.sources!({ source: 'collection:entry-probe-posts' })).toEqual(sourceItemType(probePosts.fields))
    expect(types.sources!({ source: 'collection:nope' })).toBeUndefined()
    // An item template's entry is the item it is shown for (decision 0013); a source that is gone gives nothing.
    expect(treeTypes(probePosts.fields, 'collection:entry-probe-posts').entry).toEqual(sourceItemType(probePosts.fields))
    expect(treeTypes(probePosts.fields, 'collection:nope').entry).toBeUndefined()
    expect(sourceItemValue({ id: 'p1', data: { title: 'Hallo', id: 'not this' }, path: '/blog/hallo' })).toEqual({ title: 'Hallo', id: 'p1', path: '/blog/hallo' })
  })

  it('takes islands in a tree field: the visitor in a server island, state and actions in a client island (editor plan C4b)', async () => {
    const path = (root: string, ...keys: string[]) => ({ type: 'path', root, keys })
    const text = (id: string, value: unknown) => ({ id, type: 'text', value })
    const greeting = {
      id: 'greeting',
      type: 'island',
      render: 'server',
      children: [{
        id: 'signed-in',
        type: 'if',
        condition: { kind: 'binding', expression: path('visitor', 'signedIn') },
        then: [{ id: 'hello', type: 'element', tag: 'p', children: [text('hello-name', { kind: 'binding', expression: path('visitor', 'name') })] }],
        else: [{ id: 'sign-in', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/account' } }, children: [text('sign-in-text', { kind: 'literal', value: { nl: 'Inloggen' } })] }]
      }]
    }
    const button = (events: unknown[]) => ({ id: 'more', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'button' } }, events, children: [text('more-text', { kind: 'literal', value: { nl: 'Meer' } })] })
    const toggle = (events: unknown[]) => ({
      id: 'toggle',
      type: 'island',
      render: 'client',
      state: { open: { type: 'boolean', initial: { kind: 'literal', value: false } }, label: { type: 'text', initial: { kind: 'literal', value: '' } } },
      children: [
        button(events),
        { id: 'shown', type: 'if', condition: { kind: 'binding', expression: path('state', 'open') }, then: [{ id: 'extra', type: 'element', tag: 'p', children: [text('extra-text', { kind: 'binding', expression: path('state', 'label') })] }] },
        { id: 'signup', type: 'element', tag: 'form', attributes: { id: { kind: 'literal', value: 'signup' } }, children: [] }
      ]
    })
    const actions = [
      { on: 'click', actions: [
        { action: 'toggleState', state: 'open' },
        { action: 'setState', state: 'label', value: path('entry', 'title') },
        { action: 'submitForm', form: 'signup' },
        { action: 'navigate', to: { kind: 'literal', value: '/over-ons' } }
      ] }
    ]
    const tree = { version: 2, nodes: [greeting, toggle(actions)] }
    const created = await createEntry(admin(), SECTIONS, { data: { title: 'Eilanden', body: tree } })
    await publishEntry(admin(), SECTIONS, created.id, {})
    expect((await getPublicEntry(admin(), SECTIONS, created.id)).data.body).toEqual(tree)

    const refused = async (nodes: unknown[]) => {
      try {
        await createEntry(admin(), SECTIONS, { data: { title: 'Fout', body: { version: 2, nodes } } })
      } catch (error) {
        expect(error).toBeInstanceOf(ShadeError)
        return ((error as ShadeError).issues ?? []).map(issue => `${issue.path}: ${issue.message}`)
      }
      throw new Error('saved')
    }
    // Nothing of the account but signed in, name and email; state no one declared; a route no plugin has.
    expect(await refused([{ ...greeting, children: [text('phone', { kind: 'binding', expression: path('visitor', 'phone') })] }])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.children\.0\.value/)])
    expect(await refused([toggle([{ on: 'click', actions: [{ action: 'toggleState', state: 'closed' }] }])])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.children\.0\.events\.0\.actions\.0\.state: The island has no state closed/)])
    expect(await refused([toggle([{ on: 'click', actions: [{ action: 'callRoute', plugin: 'wishlist', method: 'POST', route: '/items' }] }])])).toEqual([expect.stringMatching(/route: The plugin wishlist has no visitor route POST \/items/)])
  })

  it('takes plugin sources, which disappear while their plugin is off', async () => {
    registerDataSource({
      name: 'events.upcoming',
      label: 'Upcoming events',
      parameters: [{ kind: 'number', name: 'limit', label: 'Limit', required: true, min: 1, max: 5, defaultValue: 3 }],
      item: [{ kind: 'text', name: 'name', label: 'Name' }],
      resolve: async (_ctx, parameters) => Array.from({ length: 200 }, (_, index) => ({ id: String(index), data: { name: `Event ${index}`, limit: parameters.limit }, media: {}, links: {} }))
    })
    expect(() => registerDataSource({ name: 'nameless', label: 'x', parameters: [], item: [], resolve: async () => [] })).toThrow()

    const items = await resolveDataSource(admin(), 'events.upcoming', {})
    expect(items).toHaveLength(100)
    expect(items[0]!.data).toMatchObject({ limit: 3 })

    setPluginSwitch(['events'], [])
    expect((await listDataSources(admin())).some(source => source.name === 'events.upcoming')).toBe(false)
    await expect(resolveDataSource(admin(), 'events.upcoming', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
