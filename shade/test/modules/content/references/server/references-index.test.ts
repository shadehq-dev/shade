import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { findMediaUsers } from '../../../../../kernel/references/index.ts'
import { registeredDataMigration } from '../../../../../kernel/upgrades/data-migrations.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { listUnusedMedia, updateMedia, uploadMedia } from '../../../../../modules/media/media/server/media.ts'
import { createEntry, getEntryReferrers, publishEntry, saveEntry, unpublishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { deleteEntry, purgeEntry, restoreEntry } from '../../../../../modules/content/entries/server/trash.ts'
import { findReferrers, scanMediaUsers, scanReferrers } from '../../../../../modules/content/entries/server/refs.ts'
import { db as contentDb } from '../../../../../modules/content/entries/server/data.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { CARDS, loadEntryProbe, MENU, NOTES, PAGES, POSTS, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { testContext } from '../../../../testing/context.ts'
import type { MediaUser } from '../../../../../kernel/references/index.ts'

// Integration tests against Postgres (kernel/db/testing.ts).

/*
 * The references index (RS5f, amending decision 0008 point 9): written in every write's transaction, it must match a
 * full scan of every collection after every kind of write — save, publish, unpublish, trash, restore, purge, and a
 * module's own json field — and answer "who uses this" from one query.
 */

const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
const picture = (id: string, mediaId: string) => ({ id, type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: { mediaId } } } })
const link = (id: string) => ({ kind: 'entry', collection: PAGES, id, newTab: false })
const photo = async () => new Uint8Array(await sharp({ create: { width: 40, height: 40, channels: 3, background: '#3a7' } }).jpeg().toBuffer())

/** Two answers about the same thing, in a fixed order, so a comparison does not depend on row order. */
const sorted = <T>(items: T[], key: (item: T) => string): T[] => [...items].sort((a, b) => key(a).localeCompare(key(b)))

describe('the references index (RS5f)', () => {
  let test: TestDatabase
  let root: string

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
    root = await mkdtemp(path.join(tmpdir(), 'shade-refs-'))
  })
  afterEach(async () => {
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  const context = (): ServiceContext => testContext(test.db, {
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const admin = () => context()
  /** The content module's handle, as the services run on it: the scans and the index reads read the collections' tables. */
  const edb = () => contentDb({ db: test.db })

  /** The index's answer and the full scan's, about what refers to entry `id` of `slug`. */
  const referrersMatch = async (slug: string, id: string, options: { trashed?: boolean } = {}) => {
    const fromIndex = sorted(await findReferrers(edb(), slug, id, options), String)
    const fromScan = sorted(await scanReferrers(edb(), slug, id, options), String)
    expect(fromIndex).toEqual(fromScan)
    return fromIndex
  }

  /** The index's answer and the full scan's, about which entries use media `id`. */
  const mediaUsersMatch = async (id: string) => {
    const fromIndex = sorted(await findMediaUsers({ db: edb() }, id) as MediaUser[], user => `${user.collection}/${user.id}`)
    const fromScan = sorted(await scanMediaUsers(edb(), id), user => `${user.collection}/${user.id}`)
    expect(fromIndex.map(withSortedLocations)).toEqual(fromScan.map(withSortedLocations))
    return fromIndex
  }
  const withSortedLocations = (user: MediaUser): MediaUser => ({ ...user, locations: [...user.locations].sort() })

  it('matches a full scan after every kind of write: save, publish, unpublish, trash, restore, purge, json fields', async () => {
    const image = await uploadMedia(admin(), { filename: 'a.jpg', data: await photo() })
    const other = await uploadMedia(admin(), { filename: 'b.jpg', data: await photo() })
    // The alt-text rule on publish: alt text lives on the media record.
    await updateMedia(admin(), image.id, { alt: 'A' })
    await updateMedia(admin(), other.id, { alt: 'B' })
    // The target: a page. Around it: a page with the image in its SEO and in its content, a post with the image and a
    // rich text link to the target, a note related to the target, the menu's link to it, a card with the image.
    const target = await createEntry(admin(), PAGES, { data: { title: 'Target', slug: 'target', content: tree() } })
    const page = await createEntry(admin(), PAGES, {
      data: { title: 'Page', slug: 'page', content: tree(picture('p1', image.id)), seo: { image: { mediaId: image.id } } }
    })
    const post = await createEntry(admin(), POSTS, {
      data: { title: 'Post', slug: 'post', date: '2026-12-16', image: { mediaId: image.id }, body: { type: 'doc', content: [{ type: 'paragraph', kind: 'entry', collection: PAGES, id: target.id }] } }
    })
    const note = await createEntry(admin(), NOTES, { data: { title: 'Note', page: target.id } })
    await saveEntry(admin(), MENU, '1', { data: { items: [{ label: 'Target', link: link(target.id) }], note: null, button: null, align: 'left' }, baseVersionId: null })
    const card = await createEntry(admin(), CARDS, { data: { title: 'Card', card: { label: 'C', image: { mediaId: other.id } }, extras: [] } })
    await referrersMatch(PAGES, target.id)
    await mediaUsersMatch(image.id)
    await mediaUsersMatch(other.id)

    // A save changes the working copy's references: another image in the page's SEO.
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, seo: { image: { mediaId: other.id } } }, baseVersionId: page.meta.latestVersionId })
    await referrersMatch(PAGES, target.id)
    await mediaUsersMatch(image.id)
    await mediaUsersMatch(other.id)

    // A publish adds the published version's references.
    await publishEntry(admin(), PAGES, page.id, {})
    await publishEntry(admin(), POSTS, post.id, {})
    await referrersMatch(PAGES, target.id)
    await mediaUsersMatch(image.id)
    await mediaUsersMatch(other.id)

    // A save on top of a publish changes only the working copy's.
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, content: tree() }, baseVersionId: (await publishEntry(admin(), PAGES, page.id, {})).meta.latestVersionId })
    await referrersMatch(PAGES, target.id)
    await mediaUsersMatch(image.id)

    // An unpublish leaves the working copy's references only.
    await unpublishEntry(admin(), PAGES, page.id)
    await referrersMatch(PAGES, target.id)
    await mediaUsersMatch(image.id)
    await publishEntry(admin(), PAGES, page.id, {})

    // A trash keeps the entry's references (they still guard deleting the target forever), named as in the trash.
    await deleteEntry(admin(), POSTS, post.id)
    await referrersMatch(PAGES, target.id)
    // With `trashed`, the entry in the trash is listed and named as such.
    const trashed = await referrersMatch(PAGES, target.id, { trashed: true })
    expect(trashed.some(label => label.includes('(in the trash)'))).toBe(true)
    await mediaUsersMatch(image.id)

    // A restore gives them back as they were; a trash of the referring page does the same to its own labels.
    await deleteEntry(admin(), PAGES, page.id)
    await restoreEntry(admin(), PAGES, page.id)
    await referrersMatch(PAGES, target.id)

    // A purge removes the entry's own references with its rows.
    await purgeEntry(admin(), POSTS, post.id)
    await referrersMatch(PAGES, target.id)
    await mediaUsersMatch(image.id)
    await mediaUsersMatch(other.id)
    // The "who uses this entry" answer is the index's, and the note's relation still shows.
    const referrers = await getEntryReferrers(admin(), PAGES, target.id)
    expect(sorted(referrers.referrers, String)).toEqual(sorted(await scanReferrers(edb(), PAGES, target.id), String))
    expect(referrers.referrers).toContain('Note "Note"')
    expect(referrers.referrers).toContain('Menu')
    void note
    void card
  })

  it('answers "who uses this entry" from the index, and "unused media" from one query', async () => {
    const used = await uploadMedia(admin(), { filename: 'used.jpg', data: await photo() })
    const free = await uploadMedia(admin(), { filename: 'free.jpg', data: await photo() })
    const target = await createEntry(admin(), PAGES, { data: { title: 'Target', slug: 'target', content: tree() } })
    await createEntry(admin(), PAGES, { data: { title: 'Page', slug: 'page', content: tree(), seo: { image: { mediaId: used.id } } } })
    await createEntry(admin(), NOTES, { data: { title: 'Note', page: target.id } })

    expect(await getEntryReferrers(admin(), PAGES, target.id)).toEqual({ referrers: ['Note "Note"'] })
    // The index matches the scan, and the unused media are exactly the unreferenced ones.
    expect((await mediaUsersMatch(used.id)).map(user => user.collection)).toEqual(['entry-probe-pages'])
    expect((await listUnusedMedia(admin())).map(media => media.id)).toEqual([free.id])
    // A page's content tree holding the item counts too.
    const page = await createEntry(admin(), PAGES, { data: { title: 'Tree', slug: 'tree', content: tree(picture('t1', free.id)) } })
    expect((await listUnusedMedia(admin())).map(media => media.id)).toEqual([])
    expect((await mediaUsersMatch(free.id)).map(user => user.id)).toEqual([page.id])
  })

  it('fills the index once from a scan, as the core:references-index data migration does', async () => {
    const image = await uploadMedia(admin(), { filename: 'm.jpg', data: await photo() })
    await updateMedia(admin(), image.id, { alt: 'M' })
    const target = await createEntry(admin(), PAGES, { data: { title: 'Target', slug: 'target', content: tree() } })
    const page = await createEntry(admin(), PAGES, {
      data: { title: 'Page', slug: 'page', content: tree(picture('p1', image.id)), seo: { image: { mediaId: image.id } } }
    })
    await publishEntry(admin(), PAGES, page.id, {})
    await createEntry(admin(), NOTES, { data: { title: 'Note', page: target.id } })

    // The index is wiped, as before the migration ran; the task fills it batch by batch.
    await test.owner.delete(tables.references)
    const task = registeredDataMigration('core:references-index')
    expect(task).toBeDefined()
    let cursor: unknown = null
    for (let batch = 0; batch < 20; batch++) {
      const done = await task!.task.run(admin(), { cursor, signal: new AbortController().signal })
      cursor = done.cursor
      if (done.done) break
    }
    await referrersMatch(PAGES, target.id)
    await referrersMatch(PAGES, target.id, { trashed: true })
    await mediaUsersMatch(image.id)
    // The published version's references are in the index too.
    const rows = await test.owner.select().from(tables.references)
    expect(rows.filter(row => row.state === 'published').length).toBeGreaterThan(0)
  })
})
