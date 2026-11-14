import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { loadEntryProbe, MENU, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, deleteEntry, getEntry, getSingleton, listEntries, restoreEntryVersion, saveEntry } from '../../../../features/entries/server/collections.ts'
import { purgeEntry } from '../../../../features/entries/server/trash.ts'
import { markTranslationDone } from '../../../../features/entries/server/translation-state.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

// Per-field translation state (decision 0005 point 7.1; kernel additions KA14).
describe.skipIf(!TEST_DATABASE_URL)('out-of-date translations', () => {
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

  /** A page with Dutch text and its English title and slug. */
  async function translatedPage() {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    const en = await saveEntry(admin(), PAGES, page.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    return { id: page.id, versionId: en.meta.latestVersionId }
  }

  /** Saves the page's Dutch text with `changes`. */
  async function saveDutch(id: string, changes: Record<string, unknown>) {
    const current = await getEntry(admin(), PAGES, id)
    return saveEntry(admin(), PAGES, id, { data: { ...current.data, ...changes }, baseVersionId: current.meta.latestVersionId })
  }

  it('marks a translated field out of date when its default-language text changes, in each language that translated it', async () => {
    const { id } = await translatedPage()
    expect((await getEntry(admin(), PAGES, id, { locale: 'en' })).meta.outdated).toEqual([])

    await saveDutch(id, { title: 'Wie wij zijn' })
    const en = await getEntry(admin(), PAGES, id, { locale: 'en' })
    expect(en.meta.outdated).toEqual(['title'])
    // German translated nothing: its title is missing, not out of date.
    const de = await getEntry(admin(), PAGES, id, { locale: 'de' })
    expect(de.meta.outdated).toEqual([])
    expect(de.meta.missing).toContain('title')
    // Read in the default language, nothing is said.
    expect((await getEntry(admin(), PAGES, id)).meta.outdated).toBeUndefined()

    // The list names the languages with out-of-date text, per entry.
    const listed = await listEntries(admin(), PAGES, {})
    expect(listed.items.find(item => item.id === id)!.meta.outdatedLanguages).toEqual(['en'])
  })

  it('leaves a field up to date when other default-language text changes, or the same text is saved again', async () => {
    const { id } = await translatedPage()
    await saveDutch(id, { seo: { title: 'Nieuw', description: null, image: null, noindex: false } })
    await saveDutch(id, { title: 'Over ons' })
    expect((await getEntry(admin(), PAGES, id, { locale: 'en' })).meta.outdated).toEqual([])
  })

  it('clears a field when its translation is edited and saved, and only that field', async () => {
    const { id } = await translatedPage()
    await saveDutch(id, { title: 'Wie wij zijn', slug: 'wie-wij-zijn' })
    const before = await getEntry(admin(), PAGES, id, { locale: 'en' })
    expect(before.meta.outdated).toEqual(['title', 'slug'])

    const saved = await saveEntry(admin(), PAGES, id, { data: { title: 'Who we are', slug: 'about-us' }, baseVersionId: before.meta.latestVersionId, locale: 'en' })
    expect(saved.meta.outdated).toEqual(['slug'])
  })

  it('clears a field an editor marks as done, and audits it', async () => {
    const { id } = await translatedPage()
    await saveDutch(id, { title: 'Over ons!', slug: 'over-ons-nu' })
    expect(await markTranslationDone(admin(), PAGES, id, { locale: 'en', path: 'title' })).toEqual({ outdated: ['slug'] })
    expect((await getEntry(admin(), PAGES, id, { locale: 'en' })).meta.outdated).toEqual(['slug'])
    // Marking it again changes nothing.
    expect(await markTranslationDone(admin(), PAGES, id, { locale: 'en', path: 'title' })).toEqual({ outdated: ['slug'] })
    const audited = await test.db.select().from(tables.auditLog)
    expect(audited.filter(entry => entry.action === `collections.${PAGES}.update` && (entry.meta as { done?: string } | null)?.done === 'title')).toHaveLength(1)

    // Only for another language, and a translatable field of the entry.
    await expect(markTranslationDone(admin(), PAGES, id, { locale: 'nl', path: 'title' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(markTranslationDone(admin(), PAGES, id, { locale: 'en', path: 'content' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(markTranslationDone(admin(), PAGES, id, { locale: 'fr', path: 'title' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('asks for the collection’s update action to mark a field as done', async () => {
    const { id } = await translatedPage()
    const plugin = Object.create(admin(), { actor: { value: { id: SYSTEM_ACTOR_ID, role: 'plugin', name: 'plugin:nobody', plugin: 'nobody' } } }) as ServiceContext
    await expect(markTranslationDone(plugin, PAGES, id, { locale: 'en', path: 'title' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('follows a repeater item when the default language reorders the items, and forgets an item that is removed', async () => {
    const nav = await saveEntry(admin(), MENU, '1', {
      data: { items: [{ label: 'Over ons', link: { kind: 'url', url: '/over-ons', newTab: false } }, { label: 'Contact', link: { kind: 'url', url: '/contact', newTab: false } }] },
      baseVersionId: null
    })
    const [about, contact] = nav.data.items as { id: string, label: string }[]
    const translated = await saveEntry(admin(), MENU, '1', {
      data: { items: [{ id: about!.id, label: 'About us' }, { id: contact!.id, label: 'Contact' }] },
      baseVersionId: nav.meta.latestVersionId,
      locale: 'en'
    })
    // The first item's label changes; then the items swap places.
    const changed = await saveEntry(admin(), MENU, '1', {
      data: { items: [{ ...about, label: 'Wie wij zijn' }, contact] },
      baseVersionId: translated.meta.latestVersionId
    })
    expect((await getSingleton(admin(), MENU, { locale: 'en' })).meta.outdated).toEqual(['items.0.label'])
    const swapped = await saveEntry(admin(), MENU, '1', { data: { items: [contact, { ...about, label: 'Wie wij zijn' }] }, baseVersionId: changed.meta.latestVersionId })
    expect((await getSingleton(admin(), MENU, { locale: 'en' })).meta.outdated).toEqual(['items.1.label'])
    await saveEntry(admin(), MENU, '1', { data: { items: [contact] }, baseVersionId: swapped.meta.latestVersionId })
    expect((await getSingleton(admin(), MENU, { locale: 'en' })).meta.outdated).toEqual([])
    expect(await test.db.select().from(tables.entryOutdatedTranslations)).toEqual([])
  })

  it('treats restoring a version as a save of every language', async () => {
    const { id, versionId } = await translatedPage()
    await saveDutch(id, { title: 'Wie wij zijn' })
    const current = await getEntry(admin(), PAGES, id)
    // Back to "Over ons" with "About us": the source changed, its translation did not, so it stays out of date until marked.
    await restoreEntryVersion(admin(), PAGES, id, versionId!, { baseVersionId: current.meta.latestVersionId })
    expect((await getEntry(admin(), PAGES, id, { locale: 'en' })).meta.outdated).toEqual(['title'])
    await markTranslationDone(admin(), PAGES, id, { locale: 'en', path: 'title' })
    expect((await getEntry(admin(), PAGES, id, { locale: 'en' })).meta.outdated).toEqual([])
  })

  it('keeps the state while the entry is in the trash, and forgets it when the entry is deleted forever', async () => {
    const { id } = await translatedPage()
    await saveDutch(id, { title: 'Wie wij zijn' })
    await deleteEntry(admin(), PAGES, id)
    expect(await test.db.select().from(tables.entryOutdatedTranslations)).toHaveLength(1)
    await purgeEntry(admin(), PAGES, id)
    expect(await test.db.select().from(tables.entryOutdatedTranslations)).toEqual([])
  })
})
