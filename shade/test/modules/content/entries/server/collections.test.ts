import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { Entry } from '../../../../../modules/content/entries/shared/entries.ts'
import type { ErrorCode } from '../../../../../kernel/common.ts'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { CARDS, loadEntryProbe, MENU, NOTES, PAGES, POSTS, probeCollections, probePosts, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { entryProbePages } from '../../../../testing/fixtures/modules/entry-probe/server/collections.generated.sql.ts'
import { contextBeforeQuery, hold, waitingOrSettled } from '../../../../testing/interleave.ts'
import {
  compareEntryVersions,
  createEntry,
  deleteEntry,
  getEntry,
  getEntryVersion,
  getPublicEntry,
  getSingleton,
  listEntries,
  listEntryVersions,
  listPublicEntries,
  patchEntry,
  publishEntry,
  restoreEntryVersion,
  saveEntry,
  unpublishEntry
} from '../../../../../modules/content/entries/server/collections.ts'
import { createTeamMember } from '../../../../../modules/team/team/server/team.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { subscribe, unsubscribe } from '../../../../../kernel/events/index.ts'
import { setModuleSwitch } from '../../../../../kernel/module-switch.ts'
import { testContext } from '../../../../testing/context.ts'

// Integration tests against Postgres (kernel/db/testing.ts).

/** A page's tree, and the nodes the tests build it from: a heading, a picture from the media library. */
const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
const heading = (id: string, words: string) => ({ id, type: 'element', tag: 'h1', children: [{ id: `${id}-text`, type: 'text', value: { kind: 'literal', value: { nl: words } } }] })
const picture = (id: string, mediaId: string) => ({ id, type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: { mediaId } }, alt: { kind: 'literal', value: { nl: 'Foto' } } } })
/** The words of a stored tree's first heading. */
const headingOf = (content: unknown) => ((content as { nodes: unknown[] }).nodes[0] as unknown as { children: { value: { value: { nl: string } } }[] }).children[0]!.value.value.nl

/** Entry data without the `id`s list items carry, for comparing with what was sent. */
/** Repeater items without their generated ids (an entry link's `id` is its target and stays). */
function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds)
  if (value && typeof value === 'object') {
    const link = (value as { kind?: unknown }).kind === 'entry'
    return Object.fromEntries(Object.entries(value).filter(([key]) => link || key !== 'id').map(([key, child]) => [key, withoutIds(child)]))
  }
  return value
}

describe('collection service', () => {
  let test: TestDatabase
  let rebuilds: string[]
  /** The events the changes wrote (decision 0014): what the modules hear in `on`. */
  const eventNames = async () => (await test.owner.select({ name: tables.events.name }).from(tables.events)).map(row => row.name)

  afterAll(() => {
    resetEntryProbe()
    setModuleSwitch([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    // Collections with a tree, a slug, a singleton (decision 0012: the built-in collections are forms only).
    // Posts keep their summary out of the public API, for the test of public fields.
    const hidden = { ...probePosts, publicApi: { fields: ['title', 'slug', 'date'] } }
    await loadEntryProbe(test, { collections: [hidden], extend: { collections: probeCollections.map(collection => (collection.slug === POSTS ? hidden : collection)) } })
    // These tests are of the lists' own text filter, which a list uses while the search feature is off (the index is tested in search.test.ts).
    setModuleSwitch(['search'])
    rebuilds = []
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => testContext(test.db, {
    actor,
    rebuild: { request: vi.fn((reason: string) => void rebuilds.push(reason)), flush: async () => {} }
  })
  const admin = () => context()
  /** The worker's rounds: the entries' events reach the rebuild (decision 0014), and paths' moves ask for theirs. */
  const settle = async (ctx: ServiceContext = admin()) => {
    for (let round = 0; round < 6 && (await runQueuedJobs(ctx)).length; round++);
  }

  async function expectCode(promise: Promise<unknown>, code: ErrorCode): Promise<{ message: string, issues?: { path: string, message: string }[] }> {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    return error as never
  }

  const createPage = (title: string | null, slug: string | null, content: unknown = tree()) =>
    createEntry(admin(), PAGES, { data: { title, slug, content } })
  const save = (entry: Entry, data: Record<string, unknown>) =>
    saveEntry(admin(), PAGES, entry.id, { data: { ...entry.data, ...data }, baseVersionId: entry.meta.latestVersionId })

  it('answers a publish that committed even when an immediate subscriber fails after it (codebase review F4; decision 0014)', async () => {
    const heard: string[] = []
    const repair = 'a test: nothing to repair'
    subscribe('entries.entry.published', 'test.fails', () => {
      throw new Error('a subscriber broke')
    }, { delivery: 'immediate', repair })
    subscribe('entries.entry.published', 'test.hears', () => void heard.push('published'), { delivery: 'immediate', repair })
    try {
      const page = await createPage('Over', 'over')
      const published = await publishEntry(admin(), PAGES, page.id, {})
      expect(published.meta.status).toBe('published')
      // The subscribers after the failing one still ran, and the modules hear the event it wrote.
      expect(heard).toEqual(['published'])
      expect(await eventNames()).toContain('entries.entry.published')
    } finally {
      unsubscribe('entries.entry.published', 'test.fails')
      unsubscribe('entries.entry.published', 'test.hears')
    }
  })

  it('publishing the version that is already live changes nothing: no new time, audit or event', async () => {
    const page = await createPage('Al live', 'al-live')
    const first = await publishEntry(admin(), PAGES, page.id, {})
    const audits = async () => (await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'collections.pages.publish'))).length
    const events = async () => (await eventNames()).filter(name => name === 'entries.entry.published').length
    const [auditsBefore, eventsBefore] = [await audits(), await events()]
    const again = await publishEntry(admin(), PAGES, page.id, {})
    expect(again.meta.publishedAt).toBe(first.meta.publishedAt)
    expect(again.meta.publishedVersionId).toBe(first.meta.publishedVersionId)
    expect([await audits(), await events()]).toEqual([auditsBefore, eventsBefore])
  })

  it('creates incomplete drafts but only publishes complete content', async () => {
    const draft = await createPage(null, null)
    expect(draft.meta).toMatchObject({ status: 'draft', publishedVersionId: null, hasUnpublishedChanges: true })
    expect(draft.data.seo).toEqual({ title: null, description: null, image: null, noindex: false })

    const issues = await expectCode(publishEntry(admin(), PAGES, draft.id, {}), 'VALIDATION')
    expect(issues.issues?.map(issue => issue.path).sort()).toEqual(['data.slug', 'data.title'])

    const complete = await save(draft, { title: 'About', slug: 'about', content: tree(heading('h1', 'Hello')) })
    await settle()
    rebuilds.length = 0
    const published = await publishEntry(admin(), PAGES, complete.id, {})
    expect(published.meta).toMatchObject({ status: 'published', publishedVersionId: complete.meta.latestVersionId, hasUnpublishedChanges: false })
    await settle()
    expect(rebuilds).toEqual(['publish page "About"'])
    expect(await eventNames()).toContain('entries.entry.published')
  })

  it('stores a json field as its check gives it back, and refuses what the check refuses (decision 0008)', async () => {
    const page = await createPage('Home', '', tree(heading('h1', 'Hi')))
    expect(page.data.content).toEqual(tree(heading('h1', 'Hi')))
    const again = await save(page, { content: tree(heading('h1', 'Hi again')) })
    expect(headingOf(again.data.content)).toBe('Hi again')
    // The fixture's check (`entry-probe:content`) takes any object; what a tree may hold is the website module's.
    const error = await expectCode(createPage('Bad', 'bad', 'not content'), 'VALIDATION')
    expect(error.issues).toEqual([{ path: 'data.content', message: 'Content is an object' }])
    expect((await createEntry(admin(), PAGES, { data: { title: 'Empty', slug: 'empty' } })).data.content).toEqual(tree())
  })

  it('guards concurrent edits and skips snapshots for unchanged saves', async () => {
    const page = await createPage('Home', '')
    const first = await save(page, { title: 'Home 2' })
    expect(first.meta.latestVersionId).not.toBe(page.meta.latestVersionId)

    // A second editor still holds the old version.
    await expectCode(save(page, { title: 'Stale' }), 'CONFLICT')

    const again = await save(first, {})
    expect(again.meta.latestVersionId).toBe(first.meta.latestVersionId)
    const history = await listEntryVersions(admin(), PAGES, page.id, {})
    expect(history.total).toBe(2)
    expect(history.items.map(v => v.note)).toEqual([null, 'Created'])
  })

  it('lets the public API filter, search and sort only on public fields', async () => {
    // A post's summary is not public (publicApi.fields): it may not be probed one filter at a time.
    const post = await createEntry(admin(), POSTS, { data: { title: 'Contact', slug: 'contact', excerpt: 'owner@example.org' } })
    await publishEntry(admin(), POSTS, post.id, {})
    expect((await listPublicEntries(admin(), POSTS, { where: { title: { eq: 'Contact' } } } as never)).items.map(item => item.id)).toEqual([post.id])
    expect((await listPublicEntries(admin(), POSTS, {})).items[0]!.data.excerpt).toBeUndefined()

    await expectCode(listPublicEntries(admin(), POSTS, { where: { excerpt: { contains: 'owner' } } } as never), 'VALIDATION')
    await expectCode(listPublicEntries(admin(), POSTS, { sort: 'excerpt' }), 'VALIDATION')
    expect((await listPublicEntries(admin(), POSTS, { search: 'owner@voorbeeld' })).items).toEqual([])
    expect((await listPublicEntries(admin(), POSTS, { search: 'Contact' })).items.map(item => item.id)).toEqual([post.id])
  })

  it('keeps drafts off the public API until published, and restores old versions as new ones', async () => {
    const page = await createPage('Pricing', 'pricing', tree(heading('h1', 'Version one')))
    await expectCode(getPublicEntry(admin(), PAGES, 'pricing'), 'NOT_FOUND')

    const published = await publishEntry(admin(), PAGES, page.id, {})
    const edited = await save(published, { content: tree(heading('h1', 'Version two')) })
    expect(edited.meta.hasUnpublishedChanges).toBe(true)

    const live = await getPublicEntry(admin(), PAGES, 'pricing')
    expect(headingOf(live.data.content)).toBe('Version one')
    expect((await listPublicEntries(admin(), PAGES, {})).items.map(item => item.id)).toEqual([page.id])

    const restored = await restoreEntryVersion(admin(), PAGES, page.id, page.meta.latestVersionId!, { baseVersionId: edited.meta.latestVersionId })
    expect(headingOf(restored.data.content)).toBe('Version one')
    expect(restored.meta.latestVersionId).not.toBe(page.meta.latestVersionId)
    const versions = await listEntryVersions(admin(), PAGES, page.id, {})
    expect(versions.items[0]!.note).toMatch(/^Restored from /)
    expect(versions.items.find(v => v.id === page.meta.latestVersionId)?.isPublished).toBe(true)
    const old = await getEntryVersion(admin(), PAGES, page.id, page.meta.latestVersionId!)
    expect(old.data.title).toBe('Pricing')
    // What changed, compared on the server: the content as a whole, since its check describes no changes; from nothing,
    // every field the version holds. A version of no such entry is not found.
    expect(await compareEntryVersions(admin(), PAGES, page.id, edited.meta.latestVersionId!, { since: page.meta.latestVersionId! })).toEqual([{ kind: 'field', path: ['content'], labels: ['Content'] }])
    expect((await compareEntryVersions(admin(), PAGES, page.id, page.meta.latestVersionId!)).map(change => change.path.join('.'))).toEqual(['title', 'slug', 'seo.noindex', 'content'])
    await expectCode(compareEntryVersions(admin(), PAGES, page.id, page.meta.latestVersionId!, { since: '00000000-0000-4000-8000-000000000000' }), 'NOT_FOUND')
    // Restoring what is already the newest version adds nothing.
    const again = await restoreEntryVersion(admin(), PAGES, page.id, page.meta.latestVersionId!, { baseVersionId: restored.meta.latestVersionId })
    expect(again.meta.latestVersionId).toBe(restored.meta.latestVersionId)
    expect((await listEntryVersions(admin(), PAGES, page.id, {})).total).toBe(versions.total)

    await unpublishEntry(admin(), PAGES, page.id)
    await unpublishEntry(admin(), PAGES, page.id)
    await settle()
    expect(rebuilds.filter(reason => reason.startsWith('unpublish'))).toHaveLength(1)
    await expectCode(getPublicEntry(admin(), PAGES, page.id), 'NOT_FOUND')
  })

  it('reports unique violations as CONFLICT naming the field', async () => {
    await createPage('One', 'same')
    const error = await expectCode(createPage('Two', 'same'), 'CONFLICT')
    expect(error.message).toBe('Another page already uses this slug')
  })

  it('lists with where, search, status, sort and pagination', async () => {
    const a = await createPage('Alpha', 'alpha')
    await createPage('Beta', 'beta')
    await createPage('Gamma 50%', 'gamma')
    await publishEntry(admin(), PAGES, a.id, {})

    const titles = async (query: Parameters<typeof listEntries>[2]) => (await listEntries(admin(), PAGES, query)).items.map(e => e.data.title)
    expect(await titles({ sort: 'title' })).toEqual(['Alpha', 'Beta', 'Gamma 50%'])
    expect(await titles({ sort: '-title', perPage: 1, page: 2 })).toEqual(['Beta'])
    expect(await titles({ status: 'published' })).toEqual(['Alpha'])
    expect(await titles({ search: '50%', sort: 'title' })).toEqual(['Gamma 50%'])
    // Not only the title: every top-level text field, the slug among them.
    await createPage('Over ons', 'team')
    expect(await titles({ search: 'team', sort: 'title' })).toEqual(['Over ons'])
    expect(await titles({ where: { slug: { in: ['alpha', 'gamma'] } }, sort: 'title' })).toEqual(['Alpha', 'Gamma 50%'])
    expect(await titles({ where: { 'seo.noindex': { eq: false }, 'title': { contains: 'ET' } } })).toEqual(['Beta'])
    // Only the entries named (a module's column filter, E4 point 3), with the other filters; an id of nothing matches nothing.
    expect(await titles({ ids: [a.id, 'not-an-id'], sort: 'title' })).toEqual(['Alpha'])
    expect(await titles({ ids: [a.id.toUpperCase()], status: 'draft' })).toEqual([])
    expect(await titles({ ids: ['not-an-id'] })).toEqual([])

    const error = await expectCode(listEntries(admin(), PAGES, { where: { content: { eq: 1 }, title: { gt: 3 }, nope: { eq: 1 } } }), 'VALIDATION')
    expect(error.issues?.map(issue => issue.path).sort()).toEqual(['where.content', 'where.nope', 'where.title.gt'])
    // Beyond what a number column holds: VALIDATION, not a database error (codebase review F4).
    const outOfRange = await expectCode(listEntries(admin(), NOTES, { where: { price: { gt: 1e20 }, rank: { lt: 1.5 }, score: { eq: 1e15 } } }), 'VALIDATION')
    expect(outOfRange.issues?.map(issue => issue.path).sort()).toEqual(['where.price.gt', 'where.rank.lt', 'where.score.eq'])
    expect((await listEntries(admin(), NOTES, { where: { price: { gt: 2_147_483_647 }, score: { lt: 9_999_999_999_999.99 } } })).items).toEqual([])
    await expectCode(listEntries(admin(), PAGES, { sort: 'content' }), 'VALIDATION')
  })

  it('stores singletons with nested repeaters and links, created on first save', async () => {
    const empty = await getSingleton(admin(), MENU)
    expect(empty).toMatchObject({ id: '1', data: { items: [], note: null }, meta: { latestVersionId: null } })

    const about = await createPage('About', 'about')
    const data = {
      items: [
        { label: 'About', link: { kind: 'entry', collection: PAGES, id: about.id, anchor: 'team', newTab: false } },
        { label: 'Docs', link: { kind: 'url', url: 'https://docs.example.com', newTab: true } }
      ],
      note: 'Contact',
      button: null,
      align: 'left'
    }
    const saved = await saveEntry(admin(), MENU, '1', { data, baseVersionId: null })
    expect(withoutIds(saved.data)).toEqual(data)
    expect(withoutIds((await getSingleton(admin(), MENU)).data)).toEqual(data)

    // Items come back with their ids; reordering by id moves the same rows (their ids stay), and the snapshot keeps
    // the old order.
    const items = saved.data.items as { id: string, label: string }[]
    expect(items.every(item => typeof item.id === 'string')).toBe(true)
    const reordered = await saveEntry(admin(), MENU, '1', { data: { ...saved.data, items: [items[1], items[0]] }, baseVersionId: saved.meta.latestVersionId })
    expect((reordered.data.items as { id: string, label: string }[]).map(item => [item.label, item.id])).toEqual([['Docs', items[1]!.id], ['About', items[0]!.id]])
    const snapshot = await getEntryVersion(admin(), MENU, '1', saved.meta.latestVersionId!)
    expect(withoutIds(snapshot.data)).toEqual(data)

    await expectCode(saveEntry(admin(), MENU, '2', { data, baseVersionId: null }), 'NOT_FOUND')
    await expectCode(deleteEntry(admin(), MENU, '1'), 'VALIDATION')
  })

  it('patches an entry: only the fields sent change, the rest keep what they hold (RS5b)', async () => {
    const page = await createPage('Patch me', 'patch-me', tree(heading('h1', 'Old words')))
    const patched = await patchEntry(admin(), PAGES, page.id, { data: { title: 'Patched' }, baseVersionId: page.meta.latestVersionId })
    // The title changed; the slug and the tree are as they were.
    expect(patched.data.title).toBe('Patched')
    expect(patched.data.slug).toBe('patch-me')
    expect((patched.data.content as unknown[])).toEqual(page.data.content)
    // The patch is a save: a snapshot, the event, and the same conflict rule on the base version.
    expect(patched.meta.latestVersionId).not.toBe(page.meta.latestVersionId)
    await expectCode(patchEntry(admin(), PAGES, page.id, { data: { title: 'Again' }, baseVersionId: page.meta.latestVersionId }), 'CONFLICT')
    // A field the fields' schemas refuse is refused as on a save.
    await expectCode(patchEntry(admin(), PAGES, page.id, { data: { slug: 'not a slug!' }, baseVersionId: patched.meta.latestVersionId }), 'VALIDATION')
    // Nobody else's entry, and a missing one: NOT_FOUND, as a save.
    await expectCode(patchEntry(admin(), PAGES, '00000000-0000-4000-8000-000000000000ff', { data: { title: 'No' }, baseVersionId: null }), 'NOT_FOUND')
  })

  it('refuses to delete a page that is still linked, from fields or json fields', async () => {
    // A json field's value links to an entry wherever it holds one: here a tree's component property.
    const target = await createPage('Target', 'target')
    await saveEntry(admin(), MENU, '1', {
      data: { items: [{ label: 'T', link: { kind: 'entry', collection: PAGES, id: target.id, newTab: false } }] },
      baseVersionId: null
    })
    const linker = await createPage('Linker', 'linker', tree({ id: 'cta', type: 'component', component: 'cta', props: { link: { kind: 'literal', value: { kind: 'entry', collection: PAGES, id: target.id, newTab: false } } } }))

    const error = await expectCode(deleteEntry(admin(), PAGES, target.id), 'CONFLICT')
    expect(error.message).toContain('Menu')
    expect(error.message).toContain('Page "Linker"')

    await saveEntry(admin(), MENU, '1', { data: { items: [] }, baseVersionId: (await getSingleton(admin(), MENU)).meta.latestVersionId })
    await save(linker, { content: tree() })
    // Old menu history and unpublished history never block a delete.
    await deleteEntry(admin(), PAGES, target.id)
    await expectCode(getEntry(admin(), PAGES, target.id), 'NOT_FOUND')
    expect(await eventNames()).toContain('entries.entry.deleted')
  })

  it('refuses a link to a page whose delete is under way, rather than linking to a page in the trash (concurrency pass)', async () => {
    const target = await createPage('Target', 'target')
    // The delete found no referrers and is held just before it moves the page to the trash; the menu's save links to the page meanwhile.
    const held = hold()
    const deleting = deleteEntry(contextBeforeQuery(admin(), 'insert', tables.entryTrash, held.wait), PAGES, target.id)
    await held.reached
    const saving = saveEntry(admin(), MENU, '1', { data: { button: { kind: 'entry', collection: PAGES, id: target.id, newTab: false } }, baseVersionId: null })
    await waitingOrSettled(test.db, saving)
    held.release()
    await deleting
    const error = await expectCode(saving, 'VALIDATION')
    expect(error.issues).toMatchObject([{ path: 'data.button', message: 'The linked page no longer exists' }])
    expect((await getSingleton(admin(), MENU)).data.button).toBeNull()
  })

  it('lets only one of two publishes at once put an address live (concurrency pass)', async () => {
    // Ann's page was at "lente" and is renamed in its draft; Bob's page takes "lente" in its own.
    const ann = await createPage('Ann', 'lente')
    await save(ann, { slug: 'lente-oud' })
    const bob = await createPage('Bob', 'lente')
    // Ann publishes her first version (at "lente") and is held just before it goes live; Bob publishes meanwhile.
    const held = hold()
    const first = publishEntry(contextBeforeQuery(admin(), 'update', entryProbePages, held.wait), PAGES, ann.id, { versionId: ann.meta.latestVersionId! })
    await held.reached
    const second = publishEntry(admin(), PAGES, bob.id, {})
    await waitingOrSettled(test.db, second)
    held.release()
    await first
    const error = await expectCode(second, 'VALIDATION')
    expect(error.issues).toMatchObject([{ path: 'data.slug', message: expect.stringContaining('"lente"') }])
    expect((await getEntry(admin(), PAGES, bob.id)).meta.status).toBe('draft')
  })

  it('checks references exist on save and alt text on publish', async () => {
    const [image] = await test.owner.insert(tables.media).values({
      filename: 'team.jpg', storageKey: 'media/2026/10/team.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10
    }).returning()
    const missing = '6d7f9a10-0000-4000-8000-000000000000'

    const error = await expectCode(createPage('X', 'x', tree(picture('p', missing))), 'VALIDATION')
    expect(error.issues).toEqual([{ path: 'data.content.nodes.0.attributes.src.value', message: 'This file no longer exists in the media library', key: 'entries.errors.fileGone' }])
    await expectCode(createEntry(admin(), PAGES, { data: { title: 'Y', slug: 'y', seo: { image: { mediaId: missing } } } }), 'VALIDATION')

    const page = await createEntry(admin(), PAGES, { data: { title: 'Team', slug: 'team', seo: { image: { mediaId: image!.id } } } })
    const altError = await expectCode(publishEntry(admin(), PAGES, page.id, {}), 'VALIDATION')
    expect(altError.issues).toEqual([{ path: 'data.seo.image', message: 'Image "team.jpg" needs alt text before publishing' }])

    await test.owner.update(tables.media).set({ alt: 'The team' }).where(eq(tables.media.id, image!.id))
    await publishEntry(admin(), PAGES, page.id, {})
    // The database backstop: media in use cannot be deleted.
    await expect(test.owner.delete(tables.media).where(eq(tables.media.id, image!.id))).rejects.toThrow()
  })

  it('republishing a live version runs only the collection checks: a deleted media row changes nothing', async () => {
    const [image] = await test.owner.insert(tables.media).values({
      filename: 'team.jpg', storageKey: 'media/2026/10/team.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'The team'
    }).returning()
    const page = await createEntry(admin(), PAGES, { data: { title: 'Team', slug: 'team', seo: { image: { mediaId: image!.id } } } })
    const first = await publishEntry(admin(), PAGES, page.id, {})
    // The row goes behind the entry's back (the database refuses it while a page uses it, so its checks are off for the delete).
    await test.owner.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.delete(tables.media).where(eq(tables.media.id, image!.id))
    })
    const audits = async () => (await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'collections.pages.publish'))).length
    const before = await audits()
    const again = await publishEntry(admin(), PAGES, page.id, {})
    expect(again.meta.publishedAt).toBe(first.meta.publishedAt)
    expect(await audits()).toBe(before)
  })

  it('checks that media is the kind its field takes; a json field\'s check decides for its value', async () => {
    const [pdf, photo] = await test.owner.insert(tables.media).values([
      { filename: 'menu.pdf', storageKey: 'media/2026/10/menu.pdf', mime: 'application/pdf', size: 1, width: 0, height: 0 },
      { filename: 'team.jpg', storageKey: 'media/2026/10/team2.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'Team' }
    ]).returning()

    const inSeo = await expectCode(createEntry(admin(), PAGES, { data: { title: 'B', slug: 'b', seo: { image: { mediaId: pdf!.id } } } }), 'VALIDATION')
    expect(inSeo.issues).toEqual([{ path: 'data.seo.image', message: 'This file is not an image', key: 'entries.errors.notAnImage' }])
    // Core takes a file of any type inside a json field (only its check knows what each place takes: the website
    // module's refuses a PDF as an image), as long as it exists.
    await createPage('A', 'a', tree(picture('p', pdf!.id)))
    await createPage('D', 'd', tree(picture('p', photo!.id)))
  })

  it('validates select options and enforces collection permissions', async () => {
    const error = await expectCode(saveEntry(admin(), MENU, '1', { data: { align: 'center' }, baseVersionId: null }), 'VALIDATION')
    expect(error.issues?.[0]?.path).toBe('data.align')

    const editor = await createTeamMember(admin(), { email: 'ed@example.com', name: 'Ed', role: 'editor' })
    const ai = await createTeamMember(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    const asEditor = context({ id: editor.id, role: 'editor', name: 'Ed' })
    await createEntry(asEditor, POSTS, { data: { title: 'By editor' } })
    await createEntry(asEditor, PAGES, { data: { title: 'By editor', slug: 'by-editor' } })
    // The ai role reads and drafts pages, but has nothing on cards.
    await expectCode(listEntries(context({ id: ai.id, role: 'ai', name: 'Bot' }), CARDS, {}), 'FORBIDDEN')
    await expectCode(compareEntryVersions(context({ id: ai.id, role: 'ai', name: 'Bot' }), CARDS, '00000000-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000000'), 'FORBIDDEN')
    await expectCode(listEntries(context(null), PAGES, {}), 'UNAUTHORIZED')
    await expectCode(listEntries(admin(), 'nope', {}), 'NOT_FOUND')
    await expectCode(getEntry(admin(), PAGES, 'not-a-uuid'), 'NOT_FOUND')
  })
})
