import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { loadEntryProbe, MENU, NOTES, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, getEntry, getEntryVersion, getSingleton, publishEntry, restoreEntryVersion, saveEntry } from '../../../../features/entries/server/collections.ts'
import { getPublicEntry, listPublicEntries } from '../../../../features/entries/server/published.ts'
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

  /** The worker's rounds: the entries' events reach the rebuild (decision 0051), and paths' moves ask for theirs. */
  const settle = async (ctx: ServiceContext = admin()) => {
    for (let round = 0; round < 6 && (await runQueuedJobs(ctx)).length; round++);
  }

  it('asks for a rebuild when a language of a live collection with a public API is saved (codebase review F4)', async () => {
    const rebuilds: string[] = []
    const ctx = Object.create(admin(), { rebuild: { value: { request: (reason: string) => void rebuilds.push(reason), flush: async () => {} } } }) as ServiceContext
    const note = await createEntry(ctx, NOTES, { data: { title: 'Open dag' } })
    await settle(ctx)
    rebuilds.length = 0
    await saveEntry(ctx, NOTES, note.id, { data: { title: 'Open day' }, baseVersionId: null, locale: 'en' })
    await settle(ctx)
    expect(rebuilds).toEqual(['update note "Open day"'])
    // Unchanged: nothing to rebuild.
    await saveEntry(ctx, NOTES, note.id, { data: { title: 'Open day' }, baseVersionId: null, locale: 'en' })
    await settle(ctx)
    expect(rebuilds).toHaveLength(1)
  })

  it('refuses a save of an entry without drafts from a form read before someone else saved it, in every language (concurrency pass CP1)', async () => {
    const note = await createEntry(admin(), NOTES, { data: { title: 'Open dag', rank: 1 } })
    // B saves the title; A, whose form was open from before, saves the rank with the old title in it.
    const theirs = await saveEntry(admin(), NOTES, note.id, { data: { title: 'Open dagen', rank: 1 }, baseVersionId: null, baseUpdatedAt: note.meta.updatedAt })
    expect(theirs.meta.updatedAt).not.toBe(note.meta.updatedAt)
    await expect(saveEntry(admin(), NOTES, note.id, { data: { title: 'Open dag', rank: 2 }, baseVersionId: null, baseUpdatedAt: note.meta.updatedAt }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    await expect(saveEntry(admin(), NOTES, note.id, { data: { title: 'Open day' }, baseVersionId: null, baseUpdatedAt: note.meta.updatedAt, locale: 'en' }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect((await getEntry(admin(), NOTES, note.id)).data).toMatchObject({ title: 'Open dagen', rank: 1 })
    // From the note as it is now, both go through.
    const mine = await saveEntry(admin(), NOTES, note.id, { data: { title: 'Open dagen', rank: 2 }, baseVersionId: null, baseUpdatedAt: theirs.meta.updatedAt })
    expect(mine.data).toMatchObject({ rank: 2 })
    expect((await saveEntry(admin(), NOTES, note.id, { data: { title: 'Open days' }, baseVersionId: null, baseUpdatedAt: mine.meta.updatedAt, locale: 'en' })).data).toMatchObject({ title: 'Open days' })
  })

  it('gives related entries in the language asked for (codebase review F4)', async () => {
    const page = await createPage('Over ons', 'over-ons')
    const en = await saveEntry(admin(), PAGES, page.id, { data: { title: 'About us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), PAGES, page.id, { versionId: en.meta.latestVersionId! })
    await createEntry(admin(), NOTES, { data: { title: 'Open dag', page: page.id } })
    const [note] = (await listPublicEntries(admin(), NOTES, { locale: 'en', depth: 1 })).items
    expect(note!.data.page).toMatchObject({ id: page.id, data: { title: 'About us' } })
    const [dutch] = (await listPublicEntries(admin(), NOTES, { depth: 1 })).items
    expect(dutch!.data.page).toMatchObject({ data: { title: 'Over ons' } })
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

  it('refuses to publish a translated slug another published page still has in that language (codebase review F4)', async () => {
    const first = await createPage('Contact', 'contact')
    const english = await saveEntry(admin(), PAGES, first.id, { data: { slug: 'contact-us' }, baseVersionId: first.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), PAGES, first.id, { versionId: english.meta.latestVersionId! })
    // Renamed in a draft: the working copies free the slug, the published version still answers /en/contact-us.
    await saveEntry(admin(), PAGES, first.id, { data: { slug: 'get-in-touch' }, baseVersionId: english.meta.latestVersionId, locale: 'en' })
    const second = await createPage('Bereik ons', 'bereik-ons')
    const taken = await saveEntry(admin(), PAGES, second.id, { data: { slug: 'contact-us' }, baseVersionId: second.meta.latestVersionId, locale: 'en' })
    await expect(publishEntry(admin(), PAGES, second.id, { versionId: taken.meta.latestVersionId! }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.slug' }] })
    // In another language the same slug is free.
    const german = await saveEntry(admin(), PAGES, second.id, { data: { slug: 'kontakt' }, baseVersionId: taken.meta.latestVersionId, locale: 'en' })
    const both = await saveEntry(admin(), PAGES, second.id, { data: { slug: 'contact-us' }, baseVersionId: german.meta.latestVersionId, locale: 'de' })
    await publishEntry(admin(), PAGES, second.id, { versionId: both.meta.latestVersionId! })
  })

  it('finds a page by a translated slug only among published versions, else by its default slug (codebase review F4)', async () => {
    const first = await createPage('Eerste', 'eerste')
    const once = await saveEntry(admin(), PAGES, first.id, { data: { slug: 'contact' }, baseVersionId: first.meta.latestVersionId, locale: 'en' })
    const now = await saveEntry(admin(), PAGES, first.id, { data: { slug: 'first' }, baseVersionId: once.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), PAGES, first.id, { versionId: now.meta.latestVersionId! })
    const second = await createPage('Contact', 'contact')
    await publishEntry(admin(), PAGES, second.id, {})
    // An old version of the first page once had the English slug: the second page's default slug answers.
    expect((await getPublicEntry(admin(), PAGES, 'contact', { locale: 'en' })).id).toBe(second.id)
    expect((await getPublicEntry(admin(), PAGES, 'first', { locale: 'en' })).id).toBe(first.id)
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
