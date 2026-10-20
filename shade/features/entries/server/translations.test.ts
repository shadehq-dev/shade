import { blockView } from '../../../blocks'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { loadEntryProbe, MENU, PAGES, POSTS, resetEntryProbe } from '../../../platform/plugins/fixtures/entry-probe/testing'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createEntry, getEntry, getEntryVersion, getSingleton, restoreEntryVersion, saveEntry } from './collections'

const hero = (id: string, headline: string): BlockNode => ({
  id,
  type: 'hero',
  variant: 'centered',
  props: { eyebrow: '', headline, subheadline: 'Welkom', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null }
})

describe.skipIf(!TEST_DATABASE_URL)('entries in other languages', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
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
    createEntry(admin(), PAGES, { data: { title, slug, content } })

  it('reads a page in another language, falling back where text is missing', async () => {
    const page = await createPage('Over ons', 'over-ons')
    const en = await saveEntry(admin(), PAGES, page.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    expect(en.data).toMatchObject({ title: 'About us', slug: 'about-us' })
    expect(en.meta).toMatchObject({ locale: 'en', missing: [] })

    // The default language is untouched; German has nothing yet and falls back with a warning.
    expect((await getEntry(admin(), PAGES, page.id)).data).toMatchObject({ title: 'Over ons', slug: 'over-ons' })
    const de = await getEntry(admin(), PAGES, page.id, { locale: 'de' })
    expect(de.data).toMatchObject({ title: 'Over ons', slug: 'over-ons' })
    expect(de.meta.missing).toEqual(['title', 'slug'])

    // Reading in the default language, or a language the site does not have.
    expect((await getEntry(admin(), PAGES, page.id, { locale: 'nl' })).meta.locale).toBeUndefined()
    await expect(getEntry(admin(), PAGES, page.id, { locale: 'fr' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('lets editors save a page’s other languages, guarded against concurrent edits', async () => {
    const page = await createPage('Over ons', 'over-ons')
    const [user] = await test.db.insert(tables.users).values({ email: 'ed@example.org', name: 'Ed', role: 'editor' }).returning()
    const editor = Object.create(admin(), { actor: { value: { id: user!.id, role: 'editor', name: 'Ed' } } }) as ServiceContext
    const input = { data: { title: 'About us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' }
    const en = await saveEntry(editor, PAGES, page.id, input)
    expect(en.meta).toMatchObject({ locale: 'en' })
    expect((await getEntry(editor, PAGES, page.id, { locale: 'en' })).data).toMatchObject({ title: 'About us' })
    // The conflict guard holds in every language.
    await expect(saveEntry(editor, PAGES, page.id, input)).rejects.toMatchObject({ code: 'CONFLICT' })
    const generic = await saveEntry(editor, PAGES, page.id, { ...input, data: { title: 'About' }, baseVersionId: en.meta.latestVersionId })
    expect(generic.data).toMatchObject({ title: 'About' })
  })

  it('keeps the text of a removed language, so adding the language again brings it back', async () => {
    const page = await createPage('Over ons', 'over-ons')
    await saveEntry(admin(), PAGES, page.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    const languages = (others: { code: string, visible: boolean }[]) => test.db.update(tables.settings)
      .set({ values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others }, defaultSeo: { titleTemplate: '%s' } } as never })
    // English goes, and the page is edited in Dutch meanwhile.
    await languages([{ code: 'de', visible: false }])
    const current = await getEntry(admin(), PAGES, page.id)
    await saveEntry(admin(), PAGES, page.id, { data: { ...current.data, title: 'Over ons en meer' }, baseVersionId: current.meta.latestVersionId })
    // English comes back with its text.
    await languages([{ code: 'en', visible: true }, { code: 'de', visible: false }])
    expect((await getEntry(admin(), PAGES, page.id, { locale: 'en' })).data).toMatchObject({ title: 'About us', slug: 'about-us' })
  })

  it('keeps translated slugs unique per language', async () => {
    const first = await createPage('Contact', 'contact')
    const second = await createPage('Bereik ons', 'bereik-ons')
    await saveEntry(admin(), PAGES, first.id, { data: { slug: 'get-in-touch' }, baseVersionId: first.meta.latestVersionId, locale: 'en' })
    await expect(saveEntry(admin(), PAGES, second.id, { data: { slug: 'get-in-touch' }, baseVersionId: second.meta.latestVersionId, locale: 'en' }))
      .rejects.toMatchObject({ code: 'CONFLICT' })
    // The same slug in another language is fine.
    await saveEntry(admin(), PAGES, second.id, { data: { slug: 'get-in-touch' }, baseVersionId: second.meta.latestVersionId, locale: 'de' })
  })

  it('only changes translatable text and refuses anything else', async () => {
    const page = await createPage('Over ons', 'over-ons')
    await expect(saveEntry(admin(), PAGES, page.id, { data: { content: [], published: true } as never, baseVersionId: page.meta.latestVersionId, locale: 'en' }))
      .rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('translates block text per block, following the default language tree', async () => {
    const page = await createPage('Home', '', [hero('h1', 'Welkom thuis'), hero('h2', 'Onze diensten')])
    const en = await saveEntry(admin(), PAGES, page.id, {
      data: { title: 'Home', content: { h1: { headline: 'Welcome home', image: 'not translatable' }, gone: { headline: 'dropped' } } },
      baseVersionId: page.meta.latestVersionId,
      locale: 'en'
    })
    const content = blockView(en.data.content)
    expect(content.map(node => node.props.headline)).toEqual(['Welcome home', 'Onze diensten'])
    expect(content[0]!.props.image).toBeNull()
    expect(en.meta.missing).toEqual(['content.0.props.subheadline', 'content.1.props.headline', 'content.1.props.subheadline'])

    // A version reads in a language too (history comparison); the default language without one.
    const headlines = async (locale?: string) =>
      blockView((await getEntryVersion(admin(), PAGES, page.id, en.meta.latestVersionId!, locale ? { locale } : {})).data.content).map(node => node.props.headline)
    expect(await headlines('en')).toEqual(['Welcome home', 'Onze diensten'])
    expect(await headlines()).toEqual(['Welkom thuis', 'Onze diensten'])
  })

  it('translates the labels of the fields a Cards block shows, by item id', async () => {
    const cards: BlockNode = { id: 'c1', type: 'cards', variant: 'cards', props: { source: `collection:${POSTS}`, parameters: {}, live: false, show: [{ field: 'title', label: 'Titel' }, { field: 'date', label: '' }], columns: '3', empty: '' } }
    const page = await createPage('Nieuws', 'nieuws', [cards])
    const shown = blockView(page.data.content)[0]!.props.show as { id: string, label: string }[]
    expect(shown[0]!.id).toMatch(/^[\w-]+$/)
    const en = await saveEntry(admin(), PAGES, page.id, {
      data: { content: { c1: { show: [{ id: shown[0]!.id, label: 'Title' }] } } },
      baseVersionId: page.meta.latestVersionId,
      locale: 'en'
    })
    expect((blockView(en.data.content)[0]!.props.show as { label: string }[]).map(item => item.label)).toEqual(['Title', ''])
    // The Dutch label stays.
    expect((blockView((await getEntry(admin(), PAGES, page.id)).data.content)[0]!.props.show as { label: string }[])[0]!.label).toBe('Titel')
  })

  it('translates the items in a block repeater by item id, also after they move', async () => {
    const answer = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const faq: BlockNode = {
      id: 'q1',
      type: 'faq',
      variant: 'accordion',
      props: { headline: 'Vragen', intro: '', structuredData: false, items: [{ question: 'Wat?', answer: answer('Dit.') }, { question: 'Wie?', answer: answer('Wij.') }] }
    }
    const page = await createPage('FAQ', 'faq', [faq])
    // Saving gave every item an id; translations attach to those.
    const items = () => (blockView(page.data.content)[0]!.props.items as { id: string, question: string }[])
    const [what, who] = items()
    expect(what!.id).toMatch(/^[\w-]+$/)
    expect(who!.id).not.toBe(what!.id)

    const en = await saveEntry(admin(), PAGES, page.id, {
      data: { content: { q1: { items: [{ id: what!.id, question: 'What?' }, { id: who!.id, question: 'Who?', answer: answer('Us.') }, { id: 'gone', question: 'Dropped' }] } } },
      baseVersionId: page.meta.latestVersionId,
      locale: 'en'
    })
    const translated = () => (blockView(en.data.content)[0]!.props.items as { question: string, answer: unknown }[])
    expect(translated().map(item => item.question)).toEqual(['What?', 'Who?'])
    expect(translated()[1]!.answer).toEqual(answer('Us.'))
    // The first answer is not translated yet: it shows the default text and is reported missing.
    expect(translated()[0]!.answer).toEqual(answer('Dit.'))
    expect(en.meta.missing).toContain('content.0.props.items.0.answer')
    expect(en.meta.missing).not.toContain('content.0.props.items.0.question')
    expect(en.meta.missing).not.toContain('content.0.props.items.1.answer')

    // The default language swaps the questions: each translation stays with its own question.
    const swapped = { ...faq, props: { ...faq.props, items: [items()[1], items()[0]] } }
    const reordered = await saveEntry(admin(), PAGES, page.id, { data: { content: [swapped] }, baseVersionId: en.meta.latestVersionId })
    const english = await getEntry(admin(), PAGES, page.id, { locale: 'en' })
    expect((blockView(english.data.content)[0]!.props.items as { question: string }[]).map(item => item.question)).toEqual(['Who?', 'What?'])

    // Removing a question removes its translation.
    const fewer = { ...faq, props: { ...faq.props, items: [items()[0]] } }
    await saveEntry(admin(), PAGES, page.id, { data: { content: [fewer] }, baseVersionId: reordered.meta.latestVersionId })
    const left = await getEntry(admin(), PAGES, page.id, { locale: 'en' })
    expect((blockView(left.data.content)[0]!.props.items as { question: string }[]).map(item => item.question)).toEqual(['What?'])
  })

  it('keeps repeater translations with their items when the default language reorders them', async () => {
    const nav = await saveEntry(admin(), MENU, '1', {
      data: { items: [{ label: 'Over ons', link: { kind: 'url', url: '/over-ons', newTab: false } }, { label: 'Contact', link: { kind: 'url', url: '/contact', newTab: false } }] },
      baseVersionId: null
    })
    const [about, contact] = nav.data.items as { id: string }[]
    const translated = await saveEntry(admin(), MENU, '1', {
      data: { items: [{ id: about!.id, label: 'About us' }, { id: contact!.id, label: 'Contact' }] },
      baseVersionId: nav.meta.latestVersionId,
      locale: 'en'
    })
    expect((translated.data.items as { label: string }[]).map(item => item.label)).toEqual(['About us', 'Contact'])

    // Reorder in the default language: the English text moves with its item.
    const reordered = await saveEntry(admin(), MENU, '1', {
      data: { items: [(nav.data.items as object[])[1], (nav.data.items as object[])[0]] },
      baseVersionId: translated.meta.latestVersionId
    })
    const english = await getSingleton(admin(), MENU, { locale: 'en' })
    expect((english.data.items as { label: string }[]).map(item => item.label)).toEqual(['Contact', 'About us'])

    // Removing an item removes its translations.
    await saveEntry(admin(), MENU, '1', { data: { items: [(nav.data.items as object[])[1]] }, baseVersionId: reordered.meta.latestVersionId })
    expect(((await getSingleton(admin(), MENU, { locale: 'en' })).data.items as { label: string }[]).map(item => item.label)).toEqual(['Contact'])
  })

  it('snapshots every language, and restoring brings them back', async () => {
    const page = await createPage('Over ons', 'over-ons')
    const english = await saveEntry(admin(), PAGES, page.id, { data: { title: 'About us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    const later = await saveEntry(admin(), PAGES, page.id, { data: { title: 'About' }, baseVersionId: english.meta.latestVersionId, locale: 'en' })
    expect((await getEntryVersion(admin(), PAGES, page.id, english.meta.latestVersionId!, { locale: 'en' })).data.title).toBe('About us')

    // A default-language save keeps the English text in its snapshot too.
    const renamed = await saveEntry(admin(), PAGES, page.id, { data: { title: 'Wie wij zijn', slug: 'over-ons', content: [] }, baseVersionId: later.meta.latestVersionId })
    expect((await getEntryVersion(admin(), PAGES, page.id, renamed.meta.latestVersionId!, { locale: 'en' })).data.title).toBe('About')

    const restored = await restoreEntryVersion(admin(), PAGES, page.id, english.meta.latestVersionId!, { baseVersionId: renamed.meta.latestVersionId })
    expect(restored.data.title).toBe('Over ons')
    expect((await getEntry(admin(), PAGES, page.id, { locale: 'en' })).data.title).toBe('About us')
  })
})
