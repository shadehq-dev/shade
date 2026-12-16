import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { loadEntryProbe, NOTES, PAGES, POSTS, probeCollections, probePosts, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, listPublicEntries, publishEntry, saveEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { resolveModel } from '../../../../../modules/content/entries/server/model.ts'
import { listPublishedSummaries } from '../../../../../modules/content/entries/server/published.ts'
import { testContext } from '../../../../testing/context.ts'

// The light published read (read and publish speed RP2): what lists of addresses need, without populate, media or links.
describe('listPublishedSummaries', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    // Posts keep their summary out of the public API.
    const hidden = { ...probePosts, publicApi: { fields: ['title', 'slug', 'date'] } }
    await loadEntryProbe(test, { collections: [hidden], extend: { collections: probeCollections.map(collection => (collection.slug === POSTS ? hidden : collection)) } })
    await test.owner.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }, { code: 'de', visible: false }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db)

  const page = async (title: string, slug: string, noindex = false) => {
    const created = await createEntry(admin(), PAGES, { data: { title, slug, seo: { noindex } } })
    await publishEntry(admin(), PAGES, created.id, {})
    return created
  }

  it('gives the published version only, never a draft or a newer unpublished save', async () => {
    const about = await page('Over ons', 'over-ons', true)
    const draft = await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept' } })
    await saveEntry(admin(), PAGES, about.id, { data: { title: 'Nieuw', slug: 'nieuw' }, baseVersionId: about.meta.latestVersionId })

    const summaries = (await listPublishedSummaries(admin(), PAGES, { fields: ['seo.noindex'] })).items
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({ id: about.id, slug: 'over-ons', title: 'Over ons', fields: { 'seo.noindex': true } })
    expect(typeof summaries[0]!.publishedAt).toBe('string')
    expect(typeof summaries[0]!.updatedAt).toBe('string')
    expect(summaries.map(summary => summary.id)).not.toContain(draft.id)
  })

  it('writes its dates as the full read does, with microseconds in the database and an offset other than UTC', async () => {
    const about = await page('Over ons', 'over-ons')
    const model = resolveModel(PAGES)
    await test.owner.execute(sql`update ${model.main.table} set published_at = '2026-11-01 10:11:12.123987+02'::timestamptz`)
    await test.owner.execute(sql`update ${model.versions!.table} set version_created_at = '2026-11-03 00:00:00.9996+05:30'::timestamptz`)
    const [summary] = (await listPublishedSummaries(admin(), PAGES, {})).items
    const full = (await listPublicEntries(admin(), PAGES, {})).items.find(item => item.id === about.id)!
    expect(summary).toMatchObject({ id: about.id, publishedAt: '2026-11-01T08:11:12.123Z', updatedAt: '2026-11-02T18:30:00.999Z' })
    expect({ publishedAt: summary!.publishedAt, updatedAt: summary!.updatedAt }).toEqual({ publishedAt: full.publishedAt, updatedAt: full.updatedAt })
  })

  it('reads a language with its translated slug and title, falling back where they are missing', async () => {
    const about = await page('Over ons', 'over-ons')
    const contact = await page('Contact', 'contact')
    const en = await saveEntry(admin(), PAGES, about.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: about.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), PAGES, about.id, { versionId: en.meta.latestVersionId! })

    const english = (await listPublishedSummaries(admin(), PAGES, { locale: 'en' })).items
    expect(english.find(summary => summary.id === about.id)).toMatchObject({ slug: 'about-us', title: 'About us' })
    expect(english.find(summary => summary.id === contact.id)).toMatchObject({ slug: 'contact', title: 'Contact' })
    // The default language is untouched; a hidden language is refused as the content API refuses it.
    expect((await listPublishedSummaries(admin(), PAGES, {})).items.find(summary => summary.id === about.id)).toMatchObject({ slug: 'over-ons' })
    await expect(listPublishedSummaries(admin(), PAGES, { locale: 'de' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('reads only the ids asked for, and nothing for ids that are not published entries', async () => {
    const one = await page('Een', 'een')
    await page('Twee', 'twee')
    expect((await listPublishedSummaries(admin(), PAGES, { ids: [one.id, 'not-a-uuid', '00000000-0000-4000-8000-000000000000'] })).items.map(summary => summary.id)).toEqual([one.id])
    expect((await listPublishedSummaries(admin(), PAGES, { ids: [] })).items).toEqual([])
  })

  it('pages the summaries (RS5i): the old call returns the first page with a next, the next page follows it', async () => {
    const made = [await page('Een', 'een'), await page('Twee', 'twee'), await page('Drie', 'drie')]
    const first = await listPublishedSummaries(admin(), PAGES, { perPage: 2 })
    expect(first.items).toHaveLength(2)
    expect(first.next).toBe(2)
    const second = await listPublishedSummaries(admin(), PAGES, { perPage: 2, page: first.next })
    expect(second.items).toHaveLength(1)
    expect(second.next).toBeUndefined()
    // The pages hold every published summary once, in the list's order.
    expect([...first.items, ...second.items].map(summary => summary.id).sort()).toEqual(made.map(entry => entry.id).sort())
  })

  it('refuses a field the public API hides, an unknown one and one that is not a plain value', async () => {
    // A post's summary is not public (publicApi.fields).
    const post = await createEntry(admin(), POSTS, { data: { title: 'Contact', slug: 'contact', date: '2026-11-01', excerpt: 'owner@example.org' } })
    await publishEntry(admin(), POSTS, post.id, {})
    expect((await listPublishedSummaries(admin(), POSTS, { fields: ['date'] })).items[0]).toMatchObject({ id: post.id, title: 'Contact', fields: { date: '2026-11-01' } })
    await expect(listPublishedSummaries(admin(), POSTS, { fields: ['excerpt'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(listPublishedSummaries(admin(), PAGES, { fields: ['seo.nothing'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(listPublishedSummaries(admin(), PAGES, { fields: ['seo'] })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('reads a collection without drafts from its main table, and refuses a reader without read access', async () => {
    const note = await createEntry(admin(), NOTES, { data: { title: 'Notitie', rank: 3 } })
    expect((await listPublishedSummaries(admin(), NOTES, { fields: ['rank'] })).items).toMatchObject([{ id: note.id, slug: null, title: 'Notitie', fields: { rank: 3 } }])
    const plugin = Object.create(admin(), { actor: { value: { id: SYSTEM_ACTOR_ID, role: 'package', name: 'package:nobody', plugin: 'nobody' } } }) as ServiceContext
    await expect(listPublishedSummaries(plugin, PAGES, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
