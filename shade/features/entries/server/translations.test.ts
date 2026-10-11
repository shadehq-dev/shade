import '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { getPageVersion } from '../../pages/server/pages'
import { builtinCollections, clearCollections, registerCollections } from '../shared'
import { createEntry, getEntry, getEntryVersion, getSingleton, restoreEntryVersion, saveEntry } from './collections'

const hero = (id: string, headline: string): BlockNode => ({
  id,
  type: 'hero',
  variant: 'centered',
  props: { eyebrow: '', headline, subheadline: 'Welkom', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null }
})

describe.skipIf(!TEST_DATABASE_URL)('entries in other languages', () => {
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
      values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }, { code: 'de', visible: false }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const createPage = (title: string, slug: string, content: BlockNode[] = []) =>
    createEntry(admin(), 'pages', { data: { title, slug, content } })

  it('reads a page in another language, falling back where text is missing', async () => {
    const page = await createPage('Over ons', 'over-ons')
    const en = await saveEntry(admin(), 'pages', page.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    expect(en.data).toMatchObject({ title: 'About us', slug: 'about-us' })
    expect(en.meta).toMatchObject({ locale: 'en', missing: [] })

    // The default language is untouched; German has nothing yet and falls back with a warning.
    expect((await getEntry(admin(), 'pages', page.id)).data).toMatchObject({ title: 'Over ons', slug: 'over-ons' })
    const de = await getEntry(admin(), 'pages', page.id, { locale: 'de' })
    expect(de.data).toMatchObject({ title: 'Over ons', slug: 'over-ons' })
    expect(de.meta.missing).toEqual(['title', 'slug'])

    // Reading in the default language, or a language the site does not have.
    expect((await getEntry(admin(), 'pages', page.id, { locale: 'nl' })).meta.locale).toBeUndefined()
    await expect(getEntry(admin(), 'pages', page.id, { locale: 'fr' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('keeps translated slugs unique per language', async () => {
    const first = await createPage('Contact', 'contact')
    const second = await createPage('Bereik ons', 'bereik-ons')
    await saveEntry(admin(), 'pages', first.id, { data: { slug: 'get-in-touch' }, baseVersionId: first.meta.latestVersionId, locale: 'en' })
    await expect(saveEntry(admin(), 'pages', second.id, { data: { slug: 'get-in-touch' }, baseVersionId: second.meta.latestVersionId, locale: 'en' }))
      .rejects.toMatchObject({ code: 'CONFLICT' })
    // The same slug in another language is fine.
    await saveEntry(admin(), 'pages', second.id, { data: { slug: 'get-in-touch' }, baseVersionId: second.meta.latestVersionId, locale: 'de' })
  })

  it('only changes translatable text and refuses anything else', async () => {
    const page = await createPage('Over ons', 'over-ons')
    await expect(saveEntry(admin(), 'pages', page.id, { data: { content: [], published: true } as never, baseVersionId: page.meta.latestVersionId, locale: 'en' }))
      .rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('translates block text per block, following the default language tree', async () => {
    const page = await createPage('Home', '', [hero('h1', 'Welkom thuis'), hero('h2', 'Onze diensten')])
    const en = await saveEntry(admin(), 'pages', page.id, {
      data: { title: 'Home', content: { h1: { headline: 'Welcome home', image: 'not translatable' }, gone: { headline: 'dropped' } } },
      baseVersionId: page.meta.latestVersionId,
      locale: 'en'
    })
    const content = en.data.content as BlockNode[]
    expect(content.map(node => node.props.headline)).toEqual(['Welcome home', 'Onze diensten'])
    expect(content[0]!.props.image).toBeNull()
    expect(en.meta.missing).toEqual(['content.0.props.subheadline', 'content.1.props.headline', 'content.1.props.subheadline'])

    // A page version reads in a language too (history comparison); the default language without one.
    const headlines = async (locale?: string) =>
      (await getPageVersion(admin(), page.id, en.meta.latestVersionId!, locale ? { locale } : {})).content.map(node => node.props.headline)
    expect(await headlines('en')).toEqual(['Welcome home', 'Onze diensten'])
    expect(await headlines()).toEqual(['Welkom thuis', 'Onze diensten'])
  })

  it('keeps repeater translations with their items when the default language reorders them', async () => {
    const nav = await saveEntry(admin(), 'navigation', '1', {
      data: { items: [{ label: 'Over ons', link: { kind: 'url', url: '/over-ons', newTab: false }, children: [] }, { label: 'Contact', link: { kind: 'url', url: '/contact', newTab: false }, children: [] }] },
      baseVersionId: null
    })
    const [about, contact] = nav.data.items as { id: string }[]
    const translated = await saveEntry(admin(), 'navigation', '1', {
      data: { items: [{ id: about!.id, label: 'About us' }, { id: contact!.id, label: 'Contact' }] },
      baseVersionId: nav.meta.latestVersionId,
      locale: 'en'
    })
    expect((translated.data.items as { label: string }[]).map(item => item.label)).toEqual(['About us', 'Contact'])

    // Reorder in the default language: the English text moves with its item.
    const reordered = await saveEntry(admin(), 'navigation', '1', {
      data: { items: [(nav.data.items as object[])[1], (nav.data.items as object[])[0]] },
      baseVersionId: translated.meta.latestVersionId
    })
    const english = await getSingleton(admin(), 'navigation', { locale: 'en' })
    expect((english.data.items as { label: string }[]).map(item => item.label)).toEqual(['Contact', 'About us'])

    // Removing an item removes its translations.
    await saveEntry(admin(), 'navigation', '1', { data: { items: [(nav.data.items as object[])[1]] }, baseVersionId: reordered.meta.latestVersionId })
    expect(((await getSingleton(admin(), 'navigation', { locale: 'en' })).data.items as { label: string }[]).map(item => item.label)).toEqual(['Contact'])
  })

  it('snapshots every language, and restoring brings them back', async () => {
    const page = await createPage('Over ons', 'over-ons')
    const english = await saveEntry(admin(), 'pages', page.id, { data: { title: 'About us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    const later = await saveEntry(admin(), 'pages', page.id, { data: { title: 'About' }, baseVersionId: english.meta.latestVersionId, locale: 'en' })
    expect((await getEntryVersion(admin(), 'pages', page.id, english.meta.latestVersionId!, { locale: 'en' })).data.title).toBe('About us')

    // A default-language save keeps the English text in its snapshot too.
    const renamed = await saveEntry(admin(), 'pages', page.id, { data: { title: 'Wie wij zijn', slug: 'over-ons', content: [] }, baseVersionId: later.meta.latestVersionId })
    expect((await getEntryVersion(admin(), 'pages', page.id, renamed.meta.latestVersionId!, { locale: 'en' })).data.title).toBe('About')

    const restored = await restoreEntryVersion(admin(), 'pages', page.id, english.meta.latestVersionId!, { baseVersionId: renamed.meta.latestVersionId })
    expect(restored.data.title).toBe('Over ons')
    expect((await getEntry(admin(), 'pages', page.id, { locale: 'en' })).data.title).toBe('About us')
  })
})
