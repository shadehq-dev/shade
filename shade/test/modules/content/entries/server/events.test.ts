import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { asc } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, deleteEntry, publishEntry, saveEntry, unpublishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { purgeEntry, restoreEntry } from '../../../../../modules/content/entries/server/trash.ts'
import { eventInView, type ShadeEvent } from '../../../../../kernel/events/index.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

/*
 * The entry events of the bus (decision 0014, P2b part 1): `entries.entry.saved`, `.published`, `.unpublished` and
 * `.deleted`, written in the transaction of each change, storing the version they are about (never the entry), with a
 * full view that reads that version and an external view without the fields' data.
 */

const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
const text = (id: string, words: string) => ({ id, type: 'text', props: { text: words } })

describe('entry events (decision 0014)', () => {
  let test: TestDatabase
  let root: string

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
    root = await mkdtemp(path.join(tmpdir(), 'shade-entry-events-'))
  })
  afterEach(async () => {
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  const admin = (): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const stored = async (): Promise<ShadeEvent[]> => (await test.owner.select().from(tables.events).orderBy(asc(tables.events.at), asc(tables.events.depth))).map(row => ({
    id: row.id, name: row.name, source: row.source, subject: { type: row.subjectType, id: row.subjectId }, at: row.at.toISOString(), causedBy: row.causedBy, requestId: row.requestId, data: row.data
  }))

  it('writes one event per change, in its transaction, about the version it concerns', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: tree() } })
    const saved = await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Over ons!' }, baseVersionId: page.meta.latestVersionId })
    // Unchanged: no new version, no event.
    await saveEntry(admin(), PAGES, page.id, { data: saved.data, baseVersionId: saved.meta.latestVersionId })
    const published = await publishEntry(admin(), PAGES, page.id, {})
    await unpublishEntry(admin(), PAGES, page.id)
    // Not live any more: unpublishing again changes nothing.
    await unpublishEntry(admin(), PAGES, page.id)
    await deleteEntry(admin(), PAGES, page.id)
    await restoreEntry(admin(), PAGES, page.id)

    const events = await stored()
    expect(events.map(event => [event.name, event.data])).toEqual([
      ['entries.entry.saved', { collection: PAGES, versionId: page.meta.latestVersionId, status: 'draft', title: 'Over ons', change: 'create' }],
      ['entries.entry.saved', { collection: PAGES, versionId: saved.meta.latestVersionId, status: 'draft', title: 'Over ons!', change: 'update' }],
      ['entries.entry.published', { collection: PAGES, versionId: published.meta.publishedVersionId, status: 'published', title: 'Over ons!' }],
      ['entries.entry.unpublished', { collection: PAGES, versionId: published.meta.publishedVersionId, status: 'draft', title: 'Over ons!' }],
      ['entries.entry.deleted', { collection: PAGES, versionId: saved.meta.latestVersionId, status: 'draft', title: 'Over ons!' }],
      ['entries.entry.saved', { collection: PAGES, versionId: saved.meta.latestVersionId, status: 'draft', title: 'Over ons!', change: 'untrash' }]
    ])
    expect(events.every(event => event.source === 'entries' && event.subject.type === PAGES && event.subject.id === page.id)).toBe(true)
    expect(events[0]!.causedBy).toEqual({ kind: 'member', id: SYSTEM_ACTOR_ID })
  })

  it('writes none for a change that is refused', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: tree() } })
    await expect(saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Later' }, baseVersionId: '00000000-0000-4000-8000-000000000001' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await stored()).map(event => event.name)).toEqual(['entries.entry.saved'])
  })

  it('stores a page larger than 64 KB by its version, and its full view reads that version', async () => {
    const long = tree(...Array.from({ length: 400 }, (_, index) => text(`t${index}`, 'Woorden '.repeat(30))))
    expect(JSON.stringify(long).length).toBeGreaterThan(64 * 1024)
    const page = await createEntry(admin(), PAGES, { data: { title: 'Lang', slug: 'lang', content: long } })
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Korter', content: tree() }, baseVersionId: page.meta.latestVersionId })
    const [first, second] = await stored()

    const full = await eventInView(admin(), first!, 'full')
    expect(full!.data).toMatchObject({ collection: PAGES, entry: { id: page.id, data: { title: 'Lang', content: long } } })
    expect(((await eventInView(admin(), second!, 'full'))!.data as { entry: { data: { title: string } } }).entry.data.title).toBe('Korter')
    // Ids only: the subject, no data.
    expect((await eventInView(admin(), first!, 'ids'))!.data).toBeNull()
    // External: what it is, its title and address (none for a draft never published), never its fields.
    expect((await eventInView(admin(), first!, 'external'))!.data).toEqual({ collection: PAGES, versionId: page.meta.latestVersionId, status: 'draft', title: 'Lang', path: null })
  })

  it('names the language of a translation, and its full view reads the entry in it', async () => {
    await test.owner.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: tree() } })
    const en = await saveEntry(admin(), PAGES, page.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    const translated = (await stored()).at(-1)!
    expect(translated.data).toEqual({ collection: PAGES, versionId: en.meta.latestVersionId, locale: 'en', status: 'draft', title: 'About us', change: 'update' })
    expect(((await eventInView(admin(), translated, 'full'))!.data as { entry: { data: { title: string } } }).entry.data.title).toBe('About us')
  })

  it('keeps the deleted entry readable in the full view until it is purged', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Weg', slug: 'weg', content: tree() } })
    await deleteEntry(admin(), PAGES, page.id)
    const deleted = (await stored()).find(event => event.name === 'entries.entry.deleted')!
    expect((await eventInView(admin(), deleted, 'full'))!.data).toMatchObject({ entry: { id: page.id, data: { title: 'Weg' } } })
    await purgeEntry(admin(), PAGES, page.id)
    expect((await eventInView(admin(), deleted, 'full'))!.data).toMatchObject({ collection: PAGES, title: 'Weg', entry: null })
  })
})
