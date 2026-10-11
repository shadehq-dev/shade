import '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { setPluginSwitch } from '../../../platform/plugins/switch'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createEntry, publishEntry, saveEntry } from '../../entries/server/collections'
import { createLocalStorage } from '../../media/server/storage'
import { clearDataSources, listDataSources, registerDataSource, resolveDataSource } from './sources'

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
    storage: createLocalStorage({ root: '.', publicBaseUrl: 'https://cms.example.org/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  async function published(title: string, slug: string, english?: string) {
    const page = await createEntry(admin(), 'pages', { data: { title, slug, content: [] } })
    let latest = page.meta.latestVersionId
    if (english) latest = (await saveEntry(admin(), 'pages', page.id, { data: { title: english }, baseVersionId: latest, locale: 'en' })).meta.latestVersionId
    await publishEntry(admin(), 'pages', page.id, { versionId: latest! })
    return page
  }

  it('offers a source per public collection, with settings and item fields', async () => {
    const sources = await listDataSources(admin())
    const pages = sources.find(source => source.name === 'collection:pages')!
    expect(pages.parameters.map(field => field.name)).toEqual(['sort', 'limit'])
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
