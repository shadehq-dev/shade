import { blockView, toNodeTree } from '../../../blocks'
import { builtinCollections, clearCollections, registerCollections } from '../shared'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import type { BlockNode } from '../../../blocks/types'
import type { Entry } from '../shared/entries'
import type { ErrorCode } from '../../../platform/common'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import {
  createEntry,
  deleteEntry,
  getEntry,
  getEntryVersion,
  getPublicEntry,
  getSingleton,
  listEntries,
  listEntryVersions,
  listPublicEntries,
  publishEntry,
  restoreEntryVersion,
  saveEntry,
  unpublishEntry
} from './collections'
// The page rules (save checks) register with the pages part, and what can be linked with publishing, as in the API.
import '../../pages/server/pages'
import '../../publishing/server'
import { createUser } from '../../users/server/users'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'

// Integration tests against Postgres: skipped unless SHADE_TEST_DATABASE_URL is set (see @shadestack/db/testing).

const hero = (id: string, headline: string, extra: Record<string, unknown> = {}): BlockNode => ({
  id,
  type: 'hero',
  variant: 'centered',
  props: {
    eyebrow: '', headline, subheadline: '', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null, ...extra
  }
})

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

describe.skipIf(!TEST_DATABASE_URL)('collection service', () => {
  let test: TestDatabase
  let deploys: string[]
  let hooks: string[]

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
    deploys = []
    hooks = []
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => ({
    db: test.db,
    actor,
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: vi.fn((reason: string) => void deploys.push(reason)), flush: async () => {} },
    hooks: { run: async (_ctx, name) => void hooks.push(name) }
  })
  const admin = () => context()

  async function expectCode(promise: Promise<unknown>, code: ErrorCode): Promise<{ message: string, issues?: { path: string, message: string }[] }> {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    return error as never
  }

  const createPage = (title: string | null, slug: string | null, content: BlockNode[] = []) =>
    createEntry(admin(), 'pages', { data: { title, slug, content } })
  const save = (entry: Entry, data: Record<string, unknown>) =>
    saveEntry(admin(), 'pages', entry.id, { data: { ...entry.data, ...data }, baseVersionId: entry.meta.latestVersionId })

  it('creates incomplete drafts but only publishes complete content', async () => {
    const draft = await createPage(null, null)
    expect(draft.meta).toMatchObject({ status: 'draft', publishedVersionId: null, hasUnpublishedChanges: true })
    expect(draft.data.seo).toEqual({ title: null, description: null, image: null, noindex: false, canonical: null })

    const issues = await expectCode(publishEntry(admin(), 'pages', draft.id, {}), 'VALIDATION')
    expect(issues.issues?.map(issue => issue.path).sort()).toEqual(['data.slug', 'data.title'])

    const complete = await save(draft, { title: 'About', slug: 'about', content: [hero('h1', 'Hello')] })
    const published = await publishEntry(admin(), 'pages', complete.id, {})
    expect(published.meta).toMatchObject({ status: 'published', publishedVersionId: complete.meta.latestVersionId, hasUnpublishedChanges: false })
    expect(deploys).toEqual(['publish page "About"'])
    expect(hooks).toContain('onEntryPublish')
  })

  it('validates block trees on save and stores the normalised tree, as a node tree (decision 0058)', async () => {
    const page = await createPage('Home', '', [{ ...hero('h1', '  Hi  '), variant: undefined }])
    expect(page.data.content).toEqual(toNodeTree([{ ...hero('h1', 'Hi') }]))
    // A node tree is taken as it is, and normalised the same way.
    const again = await save(page, { content: toNodeTree([{ ...hero('h1', '  Hi again  '), variant: undefined }]) })
    expect(again.data.content).toEqual(toNodeTree([{ ...hero('h1', 'Hi again') }]))
    const error = await expectCode(createPage('Bad', 'bad', [{ id: 'x', type: 'nope', props: {} }]), 'VALIDATION')
    expect(error.issues).toEqual([{ path: 'data.content.0.type', message: 'Unknown block type "nope"' }])
  })

  it('guards concurrent edits and skips snapshots for unchanged saves', async () => {
    const page = await createPage('Home', '')
    const first = await save(page, { title: 'Home 2' })
    expect(first.meta.latestVersionId).not.toBe(page.meta.latestVersionId)

    // A second editor still holds the old version.
    await expectCode(save(page, { title: 'Stale' }), 'CONFLICT')

    const again = await save(first, {})
    expect(again.meta.latestVersionId).toBe(first.meta.latestVersionId)
    const history = await listEntryVersions(admin(), 'pages', page.id, {})
    expect(history.total).toBe(2)
    expect(history.items.map(v => v.note)).toEqual([null, 'Created'])
  })

  it('lets the public API filter, search and sort only on public fields', async () => {
    // A form's notify addresses are not public (publicApi.fields): they may not be probed one filter at a time.
    const form = await createEntry(admin(), 'forms', {
      data: { title: 'Contact', fields: [{ label: 'Name', type: 'text' }], submitLabel: 'Send', successMessage: 'Thanks', notify: 'owner@example.org' }
    })
    await publishEntry(admin(), 'forms', form.id, {})
    expect((await listPublicEntries(admin(), 'forms', { where: { title: { eq: 'Contact' } } } as never)).items.map(item => item.id)).toEqual([form.id])
    expect((await listPublicEntries(admin(), 'forms', {})).items[0]!.data.notify).toBeUndefined()

    await expectCode(listPublicEntries(admin(), 'forms', { where: { notify: { contains: 'owner' } } } as never), 'VALIDATION')
    await expectCode(listPublicEntries(admin(), 'forms', { sort: 'notify' }), 'VALIDATION')
    expect((await listPublicEntries(admin(), 'forms', { search: 'owner@voorbeeld' })).items).toEqual([])
    expect((await listPublicEntries(admin(), 'forms', { search: 'Contact' })).items.map(item => item.id)).toEqual([form.id])
  })

  it('keeps drafts off the public API until published, and restores old versions as new ones', async () => {
    const page = await createPage('Pricing', 'pricing', [hero('h1', 'Version one')])
    await expectCode(getPublicEntry(admin(), 'pages', 'pricing'), 'NOT_FOUND')

    const published = await publishEntry(admin(), 'pages', page.id, {})
    const edited = await save(published, { content: [hero('h1', 'Version two')] })
    expect(edited.meta.hasUnpublishedChanges).toBe(true)

    const live = await getPublicEntry(admin(), 'pages', 'pricing')
    // The public API keeps the block view (decision 0058): the site's renderers read blocks.
    expect((live.data.content as BlockNode[])[0]!.props.headline).toBe('Version one')
    expect((await listPublicEntries(admin(), 'pages', {})).items.map(item => item.id)).toEqual([page.id])

    const restored = await restoreEntryVersion(admin(), 'pages', page.id, page.meta.latestVersionId!, { baseVersionId: edited.meta.latestVersionId })
    expect(blockView(restored.data.content)[0]!.props.headline).toBe('Version one')
    expect(restored.meta.latestVersionId).not.toBe(page.meta.latestVersionId)
    const versions = await listEntryVersions(admin(), 'pages', page.id, {})
    expect(versions.items[0]!.note).toMatch(/^Restored from /)
    expect(versions.items.find(v => v.id === page.meta.latestVersionId)?.isPublished).toBe(true)
    const old = await getEntryVersion(admin(), 'pages', page.id, page.meta.latestVersionId!)
    expect(old.data.title).toBe('Pricing')
    // Restoring what is already the newest version adds nothing.
    const again = await restoreEntryVersion(admin(), 'pages', page.id, page.meta.latestVersionId!, { baseVersionId: restored.meta.latestVersionId })
    expect(again.meta.latestVersionId).toBe(restored.meta.latestVersionId)
    expect((await listEntryVersions(admin(), 'pages', page.id, {})).total).toBe(versions.total)

    await unpublishEntry(admin(), 'pages', page.id)
    await unpublishEntry(admin(), 'pages', page.id)
    expect(deploys.filter(reason => reason.startsWith('unpublish'))).toHaveLength(1)
    await expectCode(getPublicEntry(admin(), 'pages', page.id), 'NOT_FOUND')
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
    await publishEntry(admin(), 'pages', a.id, {})

    const titles = async (query: Parameters<typeof listEntries>[2]) => (await listEntries(admin(), 'pages', query)).items.map(e => e.data.title)
    expect(await titles({ sort: 'title' })).toEqual(['Alpha', 'Beta', 'Gamma 50%'])
    expect(await titles({ sort: '-title', perPage: 1, page: 2 })).toEqual(['Beta'])
    expect(await titles({ status: 'published' })).toEqual(['Alpha'])
    expect(await titles({ search: '50%', sort: 'title' })).toEqual(['Gamma 50%'])
    // Not only the title: every top-level text field, the slug among them.
    await createPage('Over ons', 'team')
    expect(await titles({ search: 'team', sort: 'title' })).toEqual(['Over ons'])
    expect(await titles({ where: { slug: { in: ['alpha', 'gamma'] } }, sort: 'title' })).toEqual(['Alpha', 'Gamma 50%'])
    expect(await titles({ where: { 'seo.noindex': { eq: false }, 'title': { contains: 'ET' } } })).toEqual(['Beta'])

    const error = await expectCode(listEntries(admin(), 'pages', { where: { content: { eq: 1 }, title: { gt: 3 }, nope: { eq: 1 } } }), 'VALIDATION')
    expect(error.issues?.map(issue => issue.path).sort()).toEqual(['where.content', 'where.nope', 'where.title.gt'])
    await expectCode(listEntries(admin(), 'pages', { sort: 'content' }), 'VALIDATION')
  })

  it('stores singletons with nested repeaters and links, created on first save', async () => {
    const empty = await getSingleton(admin(), 'navigation')
    expect(empty).toMatchObject({ id: '1', data: { items: [], cta: { label: null, link: null } }, meta: { latestVersionId: null } })

    const about = await createPage('About', 'about')
    const data = {
      items: [
        { label: 'About', link: { kind: 'entry', collection: 'pages', id: about.id, anchor: 'team', newTab: false }, children: [] },
        { label: 'Docs', link: { kind: 'url', url: 'https://docs.example.com', newTab: true }, children: [
          { label: 'API', link: { kind: 'url', url: '/api', newTab: false } },
          { label: 'Guides', link: { kind: 'url', url: '/guides', newTab: false } }
        ] }
      ],
      cta: { label: 'Contact', link: { kind: 'url', url: '/contact', newTab: false } }
    }
    const saved = await saveEntry(admin(), 'navigation', '1', { data, baseVersionId: null })
    expect(withoutIds(saved.data)).toEqual(data)
    expect(withoutIds((await getSingleton(admin(), 'navigation')).data)).toEqual(data)

    // Items come back with their ids; reordering by id moves the same rows (their ids stay), and the snapshot keeps
    // the old order.
    const items = saved.data.items as { id: string, label: string }[]
    expect(items.every(item => typeof item.id === 'string')).toBe(true)
    const reordered = await saveEntry(admin(), 'navigation', '1', { data: { ...saved.data, items: [items[1], items[0]] }, baseVersionId: saved.meta.latestVersionId })
    expect((reordered.data.items as { id: string, label: string }[]).map(item => [item.label, item.id])).toEqual([['Docs', items[1]!.id], ['About', items[0]!.id]])
    const snapshot = await getEntryVersion(admin(), 'navigation', '1', saved.meta.latestVersionId!)
    expect(withoutIds(snapshot.data)).toEqual(data)

    await expectCode(saveEntry(admin(), 'navigation', '2', { data, baseVersionId: null }), 'NOT_FOUND')
    await expectCode(deleteEntry(admin(), 'navigation', '1'), 'VALIDATION')
  })

  it('refuses to delete a page that is still linked, from fields or block trees', async () => {
    const target = await createPage('Target', 'target')
    await saveEntry(admin(), 'navigation', '1', {
      data: { items: [{ label: 'T', link: { kind: 'entry', collection: 'pages', id: target.id, newTab: false }, children: [] }] },
      baseVersionId: null
    })
    const linker = await createPage('Linker', 'linker', [hero('h1', 'Hi', { primaryLabel: 'Go', primaryLink: { kind: 'entry', collection: 'pages', id: target.id, newTab: false } })])

    const error = await expectCode(deleteEntry(admin(), 'pages', target.id), 'CONFLICT')
    expect(error.message).toContain('Navigation')
    expect(error.message).toContain('Page "Linker"')

    await saveEntry(admin(), 'navigation', '1', { data: { items: [] }, baseVersionId: (await getSingleton(admin(), 'navigation')).meta.latestVersionId })
    await save(linker, { content: [] })
    // Old navigation history and unpublished history never block a delete.
    await deleteEntry(admin(), 'pages', target.id)
    await expectCode(getEntry(admin(), 'pages', target.id), 'NOT_FOUND')
    expect(hooks).toContain('onEntryDelete')
  })

  it('checks references exist on save and alt text on publish', async () => {
    const [image] = await test.db.insert(tables.media).values({
      filename: 'team.jpg', storageKey: 'media/2026/10/team.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10
    }).returning()
    const missing = '6d7f9a10-0000-4000-8000-000000000000'

    const error = await expectCode(createPage('X', 'x', [hero('h1', 'Hi', { image: { mediaId: missing } })]), 'VALIDATION')
    expect(error.issues).toEqual([{ path: 'data.content.0.props.image', message: 'This file no longer exists in the media library' }])
    await expectCode(createEntry(admin(), 'pages', { data: { title: 'Y', slug: 'y', seo: { image: { mediaId: missing } } } }), 'VALIDATION')

    const page = await createEntry(admin(), 'pages', { data: { title: 'Team', slug: 'team', seo: { image: { mediaId: image!.id } } } })
    const altError = await expectCode(publishEntry(admin(), 'pages', page.id, {}), 'VALIDATION')
    expect(altError.issues).toEqual([{ path: 'data.seo.image', message: 'Image "team.jpg" needs alt text before publishing' }])

    await test.db.update(tables.media).set({ alt: 'The team' }).where(eq(tables.media.id, image!.id))
    await publishEntry(admin(), 'pages', page.id, {})
    // The database backstop: media in use cannot be deleted.
    await expect(test.db.delete(tables.media).where(eq(tables.media.id, image!.id))).rejects.toThrow()
  })

  it('checks that media is the kind its field takes, in fields and in blocks', async () => {
    const [pdf, photo] = await test.db.insert(tables.media).values([
      { filename: 'menu.pdf', storageKey: 'media/2026/10/menu.pdf', mime: 'application/pdf', size: 1, width: 0, height: 0 },
      { filename: 'team.jpg', storageKey: 'media/2026/10/team2.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'Team' }
    ]).returning()
    const download = (mediaId: string): BlockNode => ({ id: 'd1', type: 'download', variant: 'card', props: { file: { mediaId }, title: '', description: '', label: 'Download' } })

    const inHero = await expectCode(createPage('A', 'a', [hero('h1', 'Hi', { image: { mediaId: pdf!.id } })]), 'VALIDATION')
    expect(inHero.issues).toEqual([{ path: 'data.content.0.props.image', message: 'This file is not an image' }])
    const inSeo = await expectCode(createEntry(admin(), 'pages', { data: { title: 'B', slug: 'b', seo: { image: { mediaId: pdf!.id } } } }), 'VALIDATION')
    expect(inSeo.issues).toEqual([{ path: 'data.seo.image', message: 'This file is not an image' }])
    // The Download block takes PDFs only.
    const inDownload = await expectCode(createPage('C', 'c', [download(photo!.id)]), 'VALIDATION')
    expect(inDownload.issues).toEqual([{ path: 'data.content.0.props.file', message: 'This type of file is not allowed here' }])

    await createPage('D', 'd', [hero('h1', 'Hi', { image: { mediaId: photo!.id } }), { ...download(pdf!.id), id: 'd2' }])
  })

  it('validates select options and enforces collection permissions', async () => {
    const error = await expectCode(saveEntry(admin(), 'footer', '1', { data: { social: [{ platform: 'myspace', url: 'https://x.test' }] }, baseVersionId: null }), 'VALIDATION')
    expect(error.issues?.[0]?.path).toBe('data.social.0.platform')

    const editor = await createUser(admin(), { email: 'ed@example.com', name: 'Ed', role: 'editor' })
    const ai = await createUser(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    const asEditor = context({ id: editor.id, role: 'editor', name: 'Ed' })
    await createEntry(asEditor, 'posts', { data: { title: 'By editor' } })
    // Pages are a collection like any other (cleanup step 4): editors write them through the generic routes too, and
    // the page rules hold there (architecture review, bug 1): a path the site uses itself is refused.
    await createEntry(asEditor, 'pages', { data: { title: 'By editor', slug: 'by-editor' } })
    const reserved = await expectCode(createEntry(asEditor, 'pages', { data: { title: 'Account', slug: 'account' } }), 'VALIDATION')
    expect(reserved.issues?.[0]).toMatchObject({ path: 'data.slug', message: '"account" is used by the site itself' })
    // The ai role reads and drafts pages now, but has nothing on the footer.
    await expectCode(listEntries(context({ id: ai.id, role: 'ai', name: 'Bot' }), 'footer', {}), 'FORBIDDEN')
    await expectCode(listEntries(context(null), 'pages', {}), 'UNAUTHORIZED')
    await expectCode(listEntries(admin(), 'nope', {}), 'NOT_FOUND')
    await expectCode(getEntry(admin(), 'pages', 'not-a-uuid'), 'NOT_FOUND')
  })
})
