// Media tells settings what kind of file a font is (registered at load, as in the API).
import '../../media/server/media'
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
import { createEntry, getPublicEntry, listPublicEntries, publishEntry, saveEntry } from '../../entries/server/collections'
import { createLocalStorage } from '../../media/server/storage'
import { createPreviewLink, createThemePreviewLink, getPreviewPage, getPublicMedia, getPublicPage, getPublicSite, listPublicPages } from './public'
import { getTheme, updateSettings, updateTheme } from '../../settings/server/settings'
import { createCustomRole } from '../../users/server/roles'
import { itemPathsOverlap } from '../../pages/server/pages'

const SECRET = 'a-preview-secret-that-is-long-enough'

describe.skipIf(!TEST_DATABASE_URL)('public read models', () => {
  let test: TestDatabase
  let imageId: string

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
        previewUrl: 'https://example.org',
        languages: { default: 'nl', others: [{ code: 'en', visible: true }, { code: 'de', visible: false }] },
        defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld', image: null },
        deployWebhookUrl: 'https://deploy.example/secret'
      } as never
    })
    const [image] = await test.db.insert(tables.media).values({ filename: 'voorbeeld.jpg', storageKey: 'voorbeeld.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'De voorbeeld' }).returning()
    imageId = image!.id
    await test.db.insert(tables.mediaLocales).values({ parentId: imageId, locale: 'en', alt: 'The sky' })
  })
  afterEach(async () => {
    await test.drop()
  })

  async function expectIssues(promise: Promise<unknown>): Promise<unknown> {
    const error = await promise.then(() => null, (caught: unknown) => caught) as { code?: string, issues?: unknown } | null
    expect(error?.code).toBe('VALIDATION')
    return error!.issues
  }

  const admin = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    storage: createLocalStorage({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const hero = (id: string, headline: string, pageId: string | null = null): BlockNode => ({
    id,
    type: 'hero',
    variant: 'centered',
    props: {
      eyebrow: '',
      headline,
      subheadline: '',
      image: { mediaId: imageId },
      primaryLabel: pageId ? 'Meer' : '',
      primaryLink: pageId ? { kind: 'entry', collection: 'pages', id: pageId, newTab: false } : null,
      secondaryLabel: '',
      secondaryLink: null
    }
  })

  async function publishedPage(title: string, slug: string, content: BlockNode[] = [], english?: Record<string, unknown>) {
    const page = await createEntry(admin(), 'pages', { data: { title, slug, content } })
    let latest = page.meta.latestVersionId
    if (english) latest = (await saveEntry(admin(), 'pages', page.id, { data: english, baseVersionId: latest, locale: 'en' })).meta.latestVersionId
    await publishEntry(admin(), 'pages', page.id, {})
    return { ...page, latest }
  }

  it('lists every page in every visible language, with translated slugs', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    const home = await publishedPage('Welkom', '')
    await createEntry(admin(), 'pages', { data: { title: 'Concept', slug: 'concept', content: [] } })

    const pages = await listPublicPages(admin())
    expect(pages.map(page => `${page.locale} ${page.path} ${page.title}`)).toEqual([
      'nl / Welkom',
      'en /en Welkom',
      'en /en/about-us About us',
      'nl /over-ons Over ons'
    ])
    expect(pages.find(page => page.path === '/en/about-us')).toMatchObject({ id: about.id, slug: 'about-us' })
    expect(pages.find(page => page.path === '/')!.id).toBe(home.id)
  })

  it('resolves a page in a language: text, SEO, media alt, links and alternates', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    const home = await publishedPage('Welkom', '', [hero('h1', 'Welkom bij Voorbeeld', about.id)], { title: 'Welcome', content: { h1: { headline: 'Welcome to Example' } } })

    const dutch = await getPublicPage(admin(), '')
    expect(dutch).toMatchObject({
      id: home.id,
      locale: 'nl',
      path: '/',
      alternates: { nl: '/', en: '/en' },
      seo: { title: 'Welkom · Voorbeeld', description: 'Het voorbeeld', canonical: 'https://example.org', noindex: false },
      links: { [about.id]: '/over-ons' }
    })
    expect(dutch.media[imageId]).toMatchObject({ alt: 'De voorbeeld', url: 'https://admin.example.org/uploads/voorbeeld.jpg' })

    const english = await getPublicPage(admin(), '', 'en')
    expect(english).toMatchObject({ locale: 'en', path: '/en', title: 'Welcome', seo: { title: 'Welcome · Voorbeeld', canonical: 'https://example.org/en' }, links: { [about.id]: '/en/about-us' } })
    expect((english.content[0]!.props as { headline: string }).headline).toBe('Welcome to Example')
    expect(english.media[imageId]!.alt).toBe('The sky')

    // Slugs are per language; hidden and unknown languages are not public.
    await expect(getPublicPage(admin(), 'about-us')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await getPublicPage(admin(), 'about-us', 'en')).id).toBe(about.id)
    await expect(getPublicPage(admin(), '', 'de')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(getPublicPage(admin(), 'concept')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('serves the site data and media per language, without secrets or hidden languages', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { slug: 'about-us' })
    const navigation = await saveEntry(admin(), 'navigation', '1', {
      data: { items: [{ label: 'Over ons', link: { kind: 'entry', collection: 'pages', id: about.id, newTab: false }, children: [] }] },
      baseVersionId: null
    })
    const items = navigation.data.items as { id: string }[]
    const translated = await saveEntry(admin(), 'navigation', '1', { data: { items: [{ id: items[0]!.id, label: 'About us' }] }, baseVersionId: navigation.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), 'navigation', '1', { versionId: translated.meta.latestVersionId! } as never)

    const site = await getPublicSite(admin(), 'en')
    expect(site.locale).toBe('en')
    expect(site.settings).not.toHaveProperty('deployWebhookUrl')
    expect(site.settings.languages).toEqual({ default: 'nl', others: [{ code: 'en', visible: true }] })
    expect(site.navigation.items[0]!.label).toBe('About us')
    expect(site.links).toEqual({ [about.id]: '/en/about-us' })
    expect((await getPublicSite(admin())).navigation.items[0]!.label).toBe('Over ons')

    expect((await getPublicMedia(admin(), [imageId, '00000000-0000-4000-8000-000000000000'], 'en')).map(media => media.alt)).toEqual(['The sky'])
  })

  it('serves the theme\'s web fonts with the address of their files', async () => {
    expect((await getPublicSite(admin())).fontFaces).toEqual([])
    const [font] = await test.db.insert(tables.media).values({ filename: 'Inter.woff2', storageKey: 'media/inter.woff2', mime: 'font/woff2', size: 64, width: 0, height: 0 }).returning()
    await updateTheme(admin(), { ...(await getTheme(admin())), webFonts: [{ family: 'Inter', mediaId: font!.id, weight: 'variable', style: 'italic' }] })
    expect((await getPublicSite(admin())).fontFaces).toEqual([{ family: 'Inter', url: 'https://admin.example.org/uploads/media/inter.woff2', weight: 'variable', style: 'italic' }])
  })

  it('uses the site name and SEO defaults of each language, falling back to the default language', async () => {
    await updateSettings(admin(), { translations: { en: { siteName: 'Example', titleTemplate: '%s | Example', description: 'The example' } } })
    const about = await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    void about
    expect((await getPublicSite(admin(), 'en')).settings.siteName).toBe('Example')
    expect((await getPublicSite(admin())).settings.siteName).toBe('Voorbeeld')
    expect((await getPublicSite(admin(), 'en')).settings).not.toHaveProperty('translations')
    expect((await getPublicPage(admin(), 'about-us', 'en')).seo).toMatchObject({ title: 'About us | Example', description: 'The example' })
    expect((await getPublicPage(admin(), 'over-ons')).seo).toMatchObject({ title: 'Over ons · Voorbeeld', description: 'Het voorbeeld' })

    // Empty fields use the default language's; a template without %s is refused.
    await updateSettings(admin(), { translations: { en: { siteName: '', titleTemplate: '' } } })
    expect((await getPublicPage(admin(), 'about-us', 'en')).seo.title).toBe('About us · Voorbeeld')
    await expect(updateSettings(admin(), { translations: { en: { titleTemplate: 'no placeholder' } } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('serves public collection entries in a language, by translated slug', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    const english = await getPublicEntry(admin(), 'pages', 'about-us', { locale: 'en' })
    expect(english).toMatchObject({ id: about.id, data: { title: 'About us', slug: 'about-us' } })
    expect((await getPublicEntry(admin(), 'pages', 'over-ons', { locale: 'en' })).data.title).toBe('About us')
    await expect(getPublicEntry(admin(), 'pages', 'about-us')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await listPublicEntries(admin(), 'pages', { locale: 'en' })).items.map(item => item.data.title)).toEqual(['About us'])
    await expect(listPublicEntries(admin(), 'pages', { locale: 'de' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('previews drafts with a short-lived signed link, hidden languages too', async () => {
    const page = await createEntry(admin(), 'pages', { data: { title: 'Concept', slug: 'concept', content: [] } })
    await saveEntry(admin(), 'pages', page.id, { data: { title: 'Entwurf' }, baseVersionId: page.meta.latestVersionId, locale: 'de' })

    const link = await createPreviewLink(admin(), page.id, undefined, SECRET)
    expect(link.url).toMatch(/^https:\/\/example\.org\/preview\?token=/)
    const preview = await getPreviewPage(admin(), link.token, SECRET)
    expect(preview).toMatchObject({ id: page.id, title: 'Concept', seo: { noindex: true } })

    const german = await createPreviewLink(admin(), page.id, undefined, SECRET, 'de')
    expect((await getPreviewPage(admin(), german.token, SECRET)).title).toBe('Entwurf')

    await expect(getPreviewPage(admin(), `${link.token}x`, SECRET)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(createPreviewLink(admin(), page.id, undefined, SECRET, 'fr')).rejects.toMatchObject({ code: 'VALIDATION' })

    // A preview shows the draft: a role that may not read pages gets no link (second architecture review).
    await createCustomRole(admin(), { key: 'site-only', name: 'Site only', description: '', actions: ['site.read'] })
    await createCustomRole(admin(), { key: 'page-reader', name: 'Page reader', description: '', actions: ['site.read', 'collections.pages.read'] })
    const as = (customRole: string): ServiceContext => ({ ...admin(), actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Pia', customRole } })
    await expect(createPreviewLink(as('site-only'), page.id, undefined, SECRET)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await createPreviewLink(as('page-reader'), page.id, undefined, SECRET)).url).toMatch(/preview\?token=/)
  })

  it('keeps page and item addresses apart from the languages, the site and each other', async () => {
    // nl is the default, en and de (hidden) the others: /en/… and /de/… are theirs.
    const slug = async (value: string) => (await expectIssues(createEntry(admin(), 'pages', { data: { title: 'X', slug: value, content: [] } })))
    expect(await slug('en/about')).toEqual([{ path: 'data.slug', message: '"en" is the address of a language of the site' }])
    expect(await slug('de')).toEqual([{ path: 'data.slug', message: '"de" is the address of a language of the site' }])
    await createEntry(admin(), 'pages', { data: { title: 'English', slug: 'english', content: [] } })

    const template = (itemPath: string) => createEntry(admin(), 'pages', { data: { title: 'Bericht', slug: `t-${itemPath.replace('/', '-')}`, templateFor: 'posts', itemPath, content: [] } })
    expect(await expectIssues(template('en'))).toEqual([{ path: 'data.itemPath', message: '"en" is the address of a language of the site' }])
    expect(await expectIssues(template('preview/x'))).toEqual([{ path: 'data.itemPath', message: '"preview" is used by the site itself' }])
    await template('nieuws')

    // Item paths may not contain one another, by whole segments.
    expect(itemPathsOverlap('news', 'news/archive')).toBe(true)
    expect(itemPathsOverlap('news/archive', 'news')).toBe(true)
    expect(itemPathsOverlap('news', 'news')).toBe(true)
    expect(itemPathsOverlap('news', 'newsletter')).toBe(false)
    expect(itemPathsOverlap('news/a', 'news/b')).toBe(false)
  })

  it('previews the theme on the home page, or the latest page', async () => {
    await expect(createThemePreviewLink(admin(), SECRET)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const about = await createEntry(admin(), 'pages', { data: { title: 'Over ons', slug: 'over-ons', content: [] } })
    expect((await getPreviewPage(admin(), (await createThemePreviewLink(admin(), SECRET)).token, SECRET)).id).toBe(about.id)
    const home = await createEntry(admin(), 'pages', { data: { title: 'Welkom', slug: '', content: [] } })
    expect((await getPreviewPage(admin(), (await createThemePreviewLink(admin(), SECRET)).token, SECRET)).id).toBe(home.id)
  })
})
