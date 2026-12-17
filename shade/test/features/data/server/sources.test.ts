import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../testing/fixtures/modules/entry-probe/testing.ts'
import { setInstalledModuleSwitch } from '../../../../kernel/modules/switch.ts'
import { SYSTEM_ACTOR_ID } from '../../../../modules/audit/audit/server/audit.ts'
import { createEntry, publishEntry, saveEntry } from '../../../../modules/content/entries/server/collections.ts'
import { createLocalFiles } from '../../../../modules/media/media/server/files/index.ts'
import type { FieldDescriptor } from '../../../../modules/content/fields/index.ts'
import { clearDataSources, dataSourceParameterIssues, dataSourceShape, filterWhere, findDataSource, listDataSources, registerDataSource, resolveDataSource, type Filter } from '../../../../features/data/server/sources.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { asTestContext } from '../../../../test/testing/context.ts'

describe('data sources', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
    await test.owner.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterEach(async () => {
    clearDataSources()
    setInstalledModuleSwitch([], [])
    await test.drop()
  })

  const admin = (): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    files: createLocalFiles({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} }
  })

  async function published(title: string, slug: string, english?: string, noindex = false) {
    const page = await createEntry(admin(), PAGES, { data: { title, slug, ...(noindex ? { seo: { noindex: true } } : {}) } })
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
    await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept' } })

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
    expect(filterWhere(filters, { filterLevel: '*', filterStarts: '*', filterCategory: null }, 'Europe/Amsterdam', now)).toEqual({})
    expect(filterWhere(filters, { filterLevel: 'senior', filterStarts: 'upcoming', filterAt: 'past', filterCategory: 'c0ffee00-0000-4000-8000-000000000000' }, 'Europe/Amsterdam', now)).toEqual({
      level: { eq: 'senior' },
      starts: { gte: '2026-10-09' },
      at: { lt: '2026-10-09T12:00:00.000Z' },
      category: { eq: 'c0ffee00-0000-4000-8000-000000000000' }
    })
    // Half past midnight in Amsterdam is still yesterday in UTC: today is the site's day (codebase review F5).
    expect(filterWhere(filters, { filterStarts: 'upcoming' }, 'Europe/Amsterdam', new Date('2026-10-08T22:30:00Z'))).toEqual({ starts: { gte: '2026-10-09' } })
  })

  it('tells a frontend how to show item fields', async () => {
    const shape = await dataSourceShape(admin(), 'collection:entry-probe-pages')
    expect(shape.find(field => field.name === 'title')).toEqual({ name: 'title', kind: 'text', label: 'Title' })
  })

  it('finds a source by name for a check, and says what its settings refuse', () => {
    const posts = findDataSource('collection:entry-probe-posts')
    expect(posts).toMatchObject({ name: 'collection:entry-probe-posts', label: 'Posts' })
    expect(posts).not.toHaveProperty('resolve')
    expect(posts!.item.some(field => field.name === 'title')).toBe(true)
    expect(findDataSource('collection:nope')).toBeUndefined()
    // Defaults fill what is missing; a limit over the cap is refused, at its path within the parameters.
    expect(dataSourceParameterIssues(posts!, { sort: '-publishedAt', limit: 6 })).toEqual([])
    expect(dataSourceParameterIssues(posts!, undefined)).toEqual([])
    expect(dataSourceParameterIssues(posts!, { limit: 500 })).toEqual([{ path: 'limit', message: expect.any(String) }])
  })

  it('takes plugin sources, which disappear while their plugin is off', async () => {
    registerDataSource({
      name: 'events.upcoming',
      label: 'Upcoming events',
      parameters: [{ kind: 'number', name: 'limit', label: 'Limit', required: true, min: 1, max: 5, defaultValue: 3 }],
      item: [{ kind: 'text', name: 'name', label: 'Name' }],
      resolve: async (_ctx, parameters, options) => Array.from({ length: 200 }, (_, index) => ({ id: String(index), data: { name: `Event ${index}`, limit: parameters.limit, ...options }, media: {}, links: {} }))
    })
    expect(() => registerDataSource({ name: 'nameless', label: 'x', parameters: [], item: [], resolve: async () => [] })).toThrow()

    const items = await resolveDataSource(admin(), 'events.upcoming', {})
    expect(items).toHaveLength(100)
    expect(items[0]!.data).toMatchObject({ limit: 3 })
    // Where it is shown: the page's language and address, as the frontend asks for each page.
    expect((await resolveDataSource(admin(), 'events.upcoming', {}, { locale: 'en', page: '/en/agenda' }))[0]!.data).toMatchObject({ locale: 'en', page: '/en/agenda' })

    expect(findDataSource('events.upcoming')?.label).toBe('Upcoming events')

    setInstalledModuleSwitch(['events'], [])
    expect((await listDataSources(admin())).some(source => source.name === 'events.upcoming')).toBe(false)
    expect(findDataSource('events.upcoming')).toBeUndefined()
    await expect(resolveDataSource(admin(), 'events.upcoming', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
