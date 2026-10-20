import '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createEntry, publishEntry, saveEntry } from '../../entries/server/collections'
import { createLocalStorage } from '../../media/server/storage'
import { createPage, updatePageMeta } from '../../pages/server/pages'
import { resolveDataSource } from '../../data/server/sources'
import { createPreviewLink, getPreviewPage, getPublicPage, listPublicPages } from './public'

const SECRET = 'a-preview-secret-that-is-long-enough'

describe.skipIf(!TEST_DATABASE_URL)('item templates', () => {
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
      values: {
        siteName: 'Voorbeeld',
        siteUrl: 'https://example.org',
        languages: { default: 'nl', others: [{ code: 'en', visible: true }] },
        defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld', image: null }
      } as never
    })
  })
  afterEach(async () => {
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

  /** A hero showing the item's title, and a List of pages whose bindings stay the List's. */
  const templateContent: BlockNode[] = [
    { id: 'hero', type: 'hero', variant: 'centered', props: { eyebrow: '', headline: { bind: 'title' }, subheadline: { bind: 'excerpt' }, image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null } },
    { id: 'more', type: 'list', variant: 'grid', props: { source: 'collection:pages', parameters: {}, columns: '3', empty: '' }, children: [
      { id: 'more-cta', type: 'cta', variant: 'inline', props: { headline: { bind: 'title' }, body: '', primaryLabel: 'Lees', primaryLink: null, secondaryLabel: '', secondaryLink: null } }
    ] }
  ]

  async function template(path = 'nieuws', english?: string) {
    const page = await createEntry(admin(), 'pages', { data: { title: 'Bericht', slug: 'sjabloon-bericht', templateFor: 'posts', itemPath: path, content: templateContent } })
    if (english) await saveEntry(admin(), 'pages', page.id, { data: { itemPath: english }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), 'pages', page.id, {})
    return page
  }

  async function post(title: string, slug: string, english?: { title: string, slug: string }) {
    const entry = await createEntry(admin(), 'posts', { data: { title, slug, date: '2026-10-01', excerpt: `Over ${title}` } })
    if (english) await saveEntry(admin(), 'posts', entry.id, { data: english, baseVersionId: entry.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), 'posts', entry.id, {})
    return entry
  }

  it('builds a page per published item at the template\'s address, in every language', async () => {
    await template('nieuws', 'news')
    await post('Nieuw fietsenrek', 'nieuw-fietsenrek', { title: 'New bike rack', slug: 'new-bike-rack' })
    await post('Open dag', 'open-dag')
    await createEntry(admin(), 'posts', { data: { title: 'Concept', slug: 'concept' } })

    const paths = (await listPublicPages(admin())).map(page => `${page.locale} ${page.path} ${page.title}`)
    expect(paths).toEqual([
      'en /en/news/new-bike-rack New bike rack',
      'en /en/news/open-dag Open dag',
      'nl /nieuws/nieuw-fietsenrek Nieuw fietsenrek',
      'nl /nieuws/open-dag Open dag'
    ])
  })

  it('resolves an item page: the template showing the item, with the item\'s SEO', async () => {
    await template('nieuws', 'news')
    const rack = await post('Nieuw fietsenrek', 'nieuw-fietsenrek', { title: 'New bike rack', slug: 'new-bike-rack' })

    const page = await getPublicPage(admin(), 'nieuws/nieuw-fietsenrek')
    expect(page).toMatchObject({ path: '/nieuws/nieuw-fietsenrek', title: 'Nieuw fietsenrek', alternates: { nl: '/nieuws/nieuw-fietsenrek', en: '/en/news/new-bike-rack' }, item: { id: rack.id, collection: 'posts' } })
    expect(page.seo).toMatchObject({ title: 'Nieuw fietsenrek · Voorbeeld', description: 'Over Nieuw fietsenrek', canonical: 'https://example.org/nieuws/nieuw-fietsenrek', noindex: false })
    expect(page.content[0]!.props).toMatchObject({ headline: 'Nieuw fietsenrek', subheadline: 'Over Nieuw fietsenrek' })
    // The List inside keeps its own bindings.
    expect(page.content[1]!.children![0]!.props.headline).toEqual({ bind: 'title' })

    expect((await getPublicPage(admin(), 'news/new-bike-rack', 'en')).title).toBe('New bike rack')
    await expect(getPublicPage(admin(), 'nieuws/bestaat-niet')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // The template is not a page of its own.
    await expect(getPublicPage(admin(), 'sjabloon-bericht')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('gives data source items their page, and previews the template with the newest item', async () => {
    const page = await template()
    await post('Open dag', 'open-dag')
    const items = await resolveDataSource(admin(), 'collection:posts', {})
    expect(items[0]!.path).toBe('/nieuws/open-dag')
    // The template is not one of the site's pages.
    expect(await resolveDataSource(admin(), 'collection:pages', {})).toEqual([])

    const link = await createPreviewLink(admin(), page.id, undefined, SECRET)
    const preview = await getPreviewPage(admin(), new URL(link.url).searchParams.get('token')!, SECRET)
    expect(preview.content[0]!.props.headline).toBe('Open dag')
    expect(preview.item?.data.title).toBe('Open dag')
  })

  it('only binds outside Lists on a template page', async () => {
    await expect(createEntry(admin(), 'pages', { data: { title: 'Los', slug: 'los', content: [templateContent[0]!] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const bad = { ...templateContent[0]!, props: { ...templateContent[0]!.props, headline: { bind: 'price' } } }
    await expect(createEntry(admin(), 'pages', { data: { title: 'Fout', slug: 'fout', templateFor: 'posts', itemPath: 'nieuws', content: [bad] } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('makes a page a template in its settings: one per collection with item pages', async () => {
    const first = await createPage(admin(), { title: 'Bericht', slug: 'bericht' })
    const saved = await updatePageMeta(admin(), first.id, { template: { collection: 'posts', path: 'nieuws' } })
    expect(saved.template).toEqual({ collection: 'posts', path: 'nieuws' })

    const second = await createPage(admin(), { title: 'Ander', slug: 'ander' })
    await expect(updatePageMeta(admin(), second.id, { template: { collection: 'posts', path: 'blog' } })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(updatePageMeta(admin(), second.id, { template: { collection: 'pages', path: 'x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await updatePageMeta(admin(), first.id, { template: null })).template).toBeNull()
  })
})
