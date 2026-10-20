import '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { setPluginSwitch } from '../../../platform/plugins/switch'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createEntry, publishEntry, saveEntry } from '../../entries/server/collections'
import { createLocalStorage } from '../../media/server/storage'
import type { FieldDescriptor } from '../../../fields'
import type { NodeTree, TreeNode } from '@shadestack/tree'
import { clearDataSources, dataBlockIssues, dataSourceShape, eachSourceIssues, filterWhere, listDataSources, registerDataSource, resolveDataSource, type Filter } from './sources'

describe.skipIf(!TEST_DATABASE_URL)('data sources', () => {
  let test: TestDatabase

  beforeAll(() => {
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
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
    storage: createLocalStorage({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  async function published(title: string, slug: string, english?: string, noindex = false) {
    const page = await createEntry(admin(), 'pages', { data: { title, slug, content: [], ...(noindex ? { seo: { noindex: true } } : {}) } })
    let latest = page.meta.latestVersionId
    if (english) latest = (await saveEntry(admin(), 'pages', page.id, { data: { title: english }, baseVersionId: latest, locale: 'en' })).meta.latestVersionId
    await publishEntry(admin(), 'pages', page.id, { versionId: latest! })
    return page
  }

  it('offers a source per public collection, with settings and item fields', async () => {
    const sources = await listDataSources(admin())
    const pages = sources.find(source => source.name === 'collection:pages')!
    // Order, number, then a filter per choice, yes/no, date and single relation field (here one, in a group).
    expect(pages.parameters.map(field => field.name)).toEqual(['sort', 'limit', 'filterSeoNoindex'])
    expect(pages.parameters[2]).toMatchObject({ kind: 'select', defaultValue: '*', options: [{ value: '*' }, { value: 'yes' }, { value: 'no' }] })
    expect(pages.item.map(field => field.name)).toContain('title')
    // Singletons (navigation, footer) are not lists.
    expect(sources.some(source => source.name === 'collection:navigation')).toBe(false)
    expect('resolve' in pages).toBe(false)
  })

  it('resolves published items with validated, capped settings, in a language', async () => {
    await published('Over ons', 'over-ons', 'About us')
    await published('Contact', 'contact')
    await createEntry(admin(), 'pages', { data: { title: 'Concept', slug: 'concept', content: [] } })

    const items = await resolveDataSource(admin(), 'collection:pages', { sort: 'title', limit: 10 })
    expect(items.map(item => item.data.title)).toEqual(['Contact', 'Over ons'])
    expect((await resolveDataSource(admin(), 'collection:pages', { sort: 'title', limit: 1 })).map(item => item.data.title)).toEqual(['Contact'])
    expect((await resolveDataSource(admin(), 'collection:pages', { sort: 'title' }, { locale: 'en' })).map(item => item.data.title)).toEqual(['Contact', 'About us'])
    // Defaults fill missing settings.
    expect(await resolveDataSource(admin(), 'collection:pages', {})).toHaveLength(2)

    await expect(resolveDataSource(admin(), 'collection:pages', { limit: 500 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(resolveDataSource(admin(), 'collection:pages', { sort: 'password' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(resolveDataSource(admin(), 'collection:nope', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(resolveDataSource(admin(), 'collection:footer', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('filters items by the settings editors choose', async () => {
    await published('Over ons', 'over-ons')
    await published('Bedankt', 'bedankt', undefined, true)

    const titles = async (filter: string) => (await resolveDataSource(admin(), 'collection:pages', { sort: 'title', filterSeoNoindex: filter })).map(item => item.data.title)
    expect(await titles('*')).toEqual(['Bedankt', 'Over ons'])
    expect(await titles('yes')).toEqual(['Bedankt'])
    expect(await titles('no')).toEqual(['Over ons'])
    await expect(resolveDataSource(admin(), 'collection:pages', { filterSeoNoindex: 'maybe' })).rejects.toMatchObject({ code: 'VALIDATION' })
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
    const shape = await dataSourceShape(admin(), 'collection:pages')
    expect(shape.find(field => field.name === 'title')).toEqual({ name: 'title', kind: 'text', label: 'Title' })

    const cards = (show: { field: string, label: string }[]) => [{ id: 'c', type: 'cards', variant: 'cards', props: { source: 'collection:pages', parameters: {}, show, columns: '3', empty: '' } }]
    expect(dataBlockIssues(cards([{ field: 'title', label: '' }]), 'content')).toEqual([])
    expect(dataBlockIssues(cards([{ field: 'title', label: '' }, { field: 'price', label: 'Prijs' }]), 'content')).toEqual([
      { path: 'content.0.props.show.1.field', message: 'Cards: items of "collection:pages" have no field "price"' }
    ])
  })

  it('checks the loops of a node tree over its data sources: Each nodes (decisions 0013, 0058)', () => {
    const each = (id: string, source: string, parameters?: Record<string, unknown>): TreeNode => ({
      id,
      type: 'each',
      source: { kind: 'literal', value: { source, ...(parameters ? { parameters: parameters as never } : {}) } },
      item: 'post',
      key: { type: 'path', root: 'post', keys: ['id'] } as never,
      children: []
    })
    const tree = (...nodes: TreeNode[]): NodeTree => ({ version: 2, nodes })
    expect(eachSourceIssues(tree(each('a', 'collection:posts', { sort: '-publishedAt', limit: 6 })), 'content')).toEqual([])
    expect(eachSourceIssues(tree(each('b', 'collection:nope')), 'content')).toEqual([{ path: 'content.nodes.0.source.value.source', message: 'The data source "collection:nope" does not exist' }])
    // Inside another node too, with the source's own settings checked.
    const nested: TreeNode = { id: 'el', type: 'element', tag: 'section', children: [each('c', 'collection:posts', { limit: 500 })] }
    expect(eachSourceIssues(tree(nested), 'content')).toEqual([{ path: 'content.nodes.0.children.0.source.value.parameters.limit', message: expect.stringMatching(/^Posts: /) }])
    // A loop over a binding is the expression checker's, not the sources'.
    const bound: TreeNode = { ...each('d', 'collection:posts'), source: { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['items'] } } } as TreeNode
    expect(eachSourceIssues(tree(bound), 'content')).toEqual([])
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
