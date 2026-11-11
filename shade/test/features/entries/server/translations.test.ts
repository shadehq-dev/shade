import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { loadEntryProbe, MENU, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, getEntry, getEntryVersion, getSingleton, restoreEntryVersion, saveEntry } from '../../../../features/entries/server/collections.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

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
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const createPage = (title: string, slug: string) =>
    createEntry(admin(), PAGES, { data: { title, slug } })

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
    const [user] = await test.db.insert(tables.teamMembers).values({ email: 'ed@example.org', name: 'Ed', role: 'editor' }).returning()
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
    // A tree holds every language itself: it is never part of another language's text.
    await expect(saveEntry(admin(), PAGES, page.id, { data: { content: { version: 2, nodes: [] }, published: true } as never, baseVersionId: page.meta.latestVersionId, locale: 'en' }))
      .rejects.toMatchObject({ code: 'VALIDATION' })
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
    const renamed = await saveEntry(admin(), PAGES, page.id, { data: { title: 'Wie wij zijn', slug: 'over-ons' }, baseVersionId: later.meta.latestVersionId })
    expect((await getEntryVersion(admin(), PAGES, page.id, renamed.meta.latestVersionId!, { locale: 'en' })).data.title).toBe('About')

    const restored = await restoreEntryVersion(admin(), PAGES, page.id, english.meta.latestVersionId!, { baseVersionId: renamed.meta.latestVersionId })
    expect(restored.data.title).toBe('Over ons')
    expect((await getEntry(admin(), PAGES, page.id, { locale: 'en' })).data.title).toBe('About us')
  })
})
