import { blockView } from '../../../blocks'
import { eq } from 'drizzle-orm'
import { listAudit, listAuditActions, recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import * as tables from '../../../exports/tables'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import type { BlockNode } from '../../../blocks/types'
import type { User } from '../../users/shared/auth'
import type { ErrorCode } from '../../../platform/common'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'

import { createEntry, getEntry, getSingleton, publishEntry, saveEntry } from '../../entries/server/collections'
import { createCustomRole } from '../../users/server/roles'
import { getPublishedLayout } from '../../layout/server/layout'
import { getPublicPage, listPublicPages } from '../../publishing/server/public'
// Moved pages redirect through the moved-address check, which listens to entries (loaded by the API's core entry).
import '../../redirects/server/paths'
import {
  createPage,
  deletePage,
  getPage,
  listPages,
  listPageVersions,
  publishPage,
  restorePageVersion,
  saveDraft,
  unpublishPage,
  updatePageMeta
} from './pages'
import { createUser } from '../../users/server/users'

// Integration tests against Postgres: skipped unless SHADE_TEST_DATABASE_URL is set (see @shadestack/db/testing).

const hero = (id: string, headline: string): BlockNode => ({
  id,
  type: 'hero',
  variant: 'centered',
  props: { eyebrow: '', headline, subheadline: '', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null }
})

describe.skipIf(!TEST_DATABASE_URL)('pages, layout and site facades', () => {
  let test: TestDatabase
  let deploys: string[]
  let hooks: { name: string, role: string | undefined }[]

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
    deploy: { request: (reason: string) => void deploys.push(reason), flush: async () => {} },
    hooks: { run: async (ctx, name) => void hooks.push({ name, role: ctx.actor?.role }) }
  })
  const admin = () => context()
  const as = (user: User) => context({ id: user.id, role: user.role, name: user.name })

  async function expectCode(promise: Promise<unknown>, code: ErrorCode) {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    return error as { message: string, issues?: { path: string, message: string }[] }
  }

  it('keeps the paths the site uses itself free', async () => {
    const error = await expectCode(createPage(admin(), { title: 'Account', slug: 'account' }), 'VALIDATION')
    expect(error.issues).toEqual([{ path: 'slug', message: '"account" is used by the site itself' }])
    await expectCode(createPage(admin(), { title: 'Preview', slug: 'preview/x' }), 'VALIDATION')
    const page = await createPage(admin(), { title: 'Accountancy', slug: 'accountancy' })
    await expectCode(updatePageMeta(admin(), page.id, { slug: 'pagefind' }), 'VALIDATION')
  })

  it('never gives two live pages one address, or a collection two live templates', async () => {
    // "About" is live at /about; a draft renames it, which frees the slug among the latest versions only.
    const about = await createPage(admin(), { title: 'About', slug: 'about' })
    await publishPage(admin(), about.id, {})
    const renamed = await createEntry(admin(), 'pages', { data: { title: 'Placeholder', slug: 'placeholder' } })
    await saveEntry(admin(), 'pages', about.id, { data: { title: 'About', slug: 'about-us', content: [] }, baseVersionId: (await getEntry(admin(), 'pages', about.id)).meta.latestVersionId })
    const second = await updatePageMeta(admin(), renamed.id, { slug: 'about' })
    const error = await expectCode(publishPage(admin(), second.id, {}), 'VALIDATION')
    expect(error.issues).toEqual([{ path: 'data.slug', message: 'Another published page has the address "about": change one of the two first' }])
    // Once the rename is live, the address is free.
    await publishPage(admin(), about.id, {})
    await publishPage(admin(), second.id, {})

    // The same for item templates: the live one counts until its change is published.
    const first = await createEntry(admin(), 'pages', { data: { title: 'Post', slug: 'post-template', templateFor: 'posts', itemPath: 'news' } })
    await publishEntry(admin(), 'pages', first.id, {})
    await saveEntry(admin(), 'pages', first.id, { data: { title: 'Post', slug: 'post-template', templateFor: null, itemPath: null }, baseVersionId: (await getEntry(admin(), 'pages', first.id)).meta.latestVersionId })
    const other = await createEntry(admin(), 'pages', { data: { title: 'Other', slug: 'other-template', templateFor: 'posts', itemPath: 'blog' } })
    const template = await expectCode(publishEntry(admin(), 'pages', other.id, {}), 'VALIDATION')
    expect(template.issues).toEqual([{ path: 'data.templateFor', message: '"Post" is the live template for these items: publish its change first' }])
    await publishEntry(admin(), 'pages', first.id, {})
    await publishEntry(admin(), 'pages', other.id, {})
  })

  it('saves page settings for someone who may not publish, and leaves publishing to the next publish', async () => {
    const page = await createPage(admin(), { title: 'About', slug: 'about' })
    await publishPage(admin(), page.id, {})
    await createCustomRole(admin(), { key: 'writer', name: 'Writer', description: '', actions: ['site.read', 'collections.pages.read', 'collections.pages.update'] })
    const writer = context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Wendy', customRole: 'writer' })
    // No refusal after the save: the change waits, the live page stays as it was.
    const saved = await updatePageMeta(writer, page.id, { title: 'About us' })
    expect(saved).toMatchObject({ title: 'About us', status: 'published' })
    expect((await getEntry(admin(), 'pages', page.id)).meta).toMatchObject({ publishedVersionId: page.draft!.id, hasUnpublishedChanges: true })
  })

  it('creates, saves, publishes and lists pages', async () => {
    const page = await createPage(admin(), { title: 'About', slug: 'about', seo: { description: 'Who we are' } })
    expect(page).toMatchObject({ status: 'draft', hasUnpublishedChanges: true, seo: { description: 'Who we are', noindex: false, image: null } })
    expect(page.draft?.note).toBe('Created')

    const v2 = await saveDraft(admin(), page.id, { content: [hero('h1', 'Hello')], baseVersionId: page.draft!.id })
    // Stored as a node tree (decision 0058), sent as the old block list here: both are taken.
    expect(v2.content.version).toBe(2)
    expect(blockView(v2.content)[0]!.props.headline).toBe('Hello')
    // Unchanged content: no new version.
    expect((await saveDraft(admin(), page.id, { content: [hero('h1', 'Hello')], baseVersionId: v2.id })).id).toBe(v2.id)
    await expectCode(saveDraft(admin(), page.id, { content: [], baseVersionId: page.draft!.id }), 'CONFLICT')

    const published = await publishPage(admin(), page.id, {})
    expect(published).toMatchObject({ status: 'published', publishedVersionId: v2.id })
    expect(deploys).toEqual(['publish page "About"'])
    await createPage(admin(), { title: 'Contact', slug: 'contact' })

    const list = await listPages(admin(), { sort: 'title', order: 'asc' })
    expect(list.items.map(item => [item.title, item.status, item.hasUnpublishedChanges])).toEqual([['About', 'published', false], ['Contact', 'draft', true]])
    expect((await listPages(admin(), { hasUnpublishedChanges: true })).items.map(item => item.title)).toEqual(['Contact'])
    expect((await listPages(admin(), { search: 'ABO' })).total).toBe(1)
    expect((await listPageVersions(admin(), page.id, {})).items.map(v => v.isPublished)).toEqual([true, false])
  })

  it('serves only published content to the site, and follows meta changes of clean live pages', async () => {
    const slugs = async () => (await listPublicPages(admin())).map(live => live.slug)
    const page = await createPage(admin(), { title: 'Home', slug: '', content: [hero('h1', 'Live')] })
    await expectCode(getPublicPage(admin(), ''), 'NOT_FOUND')
    await publishPage(admin(), page.id, {})

    // Live and clean: a title change goes live at once.
    await updatePageMeta(admin(), page.id, { title: 'Welcome' })
    expect((await getPublicPage(admin(), '')).title).toBe('Welcome')

    // With pending content edits the meta change waits for the next publish.
    const current = await getPage(admin(), page.id)
    await saveDraft(admin(), page.id, { content: [hero('h1', 'Draft')], baseVersionId: current.draft!.id })
    await updatePageMeta(admin(), page.id, { slug: 'start' })
    const live = await getPublicPage(admin(), '')
    expect(live).toMatchObject({ title: 'Welcome', slug: '' })
    expect(live.content[0]!.props.headline).toBe('Live')
    expect(await slugs()).toEqual([''])

    await publishPage(admin(), page.id, {})
    expect(await slugs()).toEqual(['start'])
    await unpublishPage(admin(), page.id)
    expect(await slugs()).toEqual([])
  })

  it('keeps the publish note in the audit log (decision 18)', async () => {
    const page = await createPage(admin(), { title: 'Prijzen', slug: 'prijzen' })
    await publishPage(admin(), page.id, { note: 'Prijzen voor 2027' })
    const [entry] = (await listAudit(admin(), { action: 'collections.pages.publish' })).items
    expect(entry).toMatchObject({ summary: 'Published page "Prijzen": Prijzen voor 2027', meta: { note: 'Prijzen voor 2027' } })
  })

  it('records unpublishing, restoring and rename redirects under their own action and target', async () => {
    const page = await createPage(admin(), { title: 'Oud', slug: 'oud', content: [hero('h1', 'One')] })
    const two = await saveDraft(admin(), page.id, { content: [hero('h1', 'Two')], baseVersionId: page.draft!.id })
    await restorePageVersion(admin(), page.id, page.draft!.id, { baseVersionId: two.id })
    await publishPage(admin(), page.id, {})
    await updatePageMeta(admin(), page.id, { slug: 'nieuw' })
    await publishPage(admin(), page.id, {})
    await unpublishPage(admin(), page.id)

    const one = async (action: string) => (await listAudit(admin(), { action })).items
    expect(await one('collections.pages.restore')).toMatchObject([{ targetId: page.id, summary: 'Restored an earlier version of page "Oud"' }])
    expect(await one('collections.pages.unpublish')).toMatchObject([{ targetId: page.id, summary: 'Unpublished page "Oud"' }])
    // Twice by hand, once by the address change (page settings on a live page go live with it).
    expect((await one('collections.pages.publish')).map(entry => entry.summary)).toEqual(Array(3).fill('Published page "Oud"'))
    // The rename redirect's entry points at the redirect itself; the page is in its details.
    const [redirect] = await test.db.select().from(tables.redirects)
    expect(await one('redirects.manage')).toMatchObject([{ targetType: 'redirect', targetId: redirect!.id, meta: { pageId: page.id } }])
  })

  it('filters the audit log by day, lists the recorded actions and refuses a malformed action', async () => {
    await createPage(admin(), { title: 'Vandaag', slug: 'vandaag' })
    const [entry] = (await listAudit(admin(), {})).items
    await test.db.update(tables.auditLog).set({ createdAt: new Date('2026-03-01T12:00:00Z') }).where(eq(tables.auditLog.id, entry!.id))
    await createPage(admin(), { title: 'Later', slug: 'later' })

    const titles = async (query: { from?: string, to?: string }) => (await listAudit(admin(), query)).items.map(item => item.summary)
    expect(await titles({ from: '2026-03-01', to: '2026-03-01' })).toEqual(['Created page "Vandaag"'])
    expect(await titles({ to: '2026-02-28' })).toEqual([])
    expect(await titles({ from: '2026-03-02' })).toEqual(['Created page "Later"'])
    await expectCode(listAudit(admin(), { from: '1 maart' }), 'VALIDATION')

    expect(await listAuditActions(admin())).toEqual(['collections.pages.create'])
    await expectCode(listAuditActions(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Editor' })), 'FORBIDDEN')
    await expect(recordAudit(test.db, admin(), { action: 'Pages publish', targetType: 'page', summary: 'x' })).rejects.toThrow(/Invalid audit action/)
  })

  it('changes only the SEO fields that were sent', async () => {
    const [image] = await test.db.insert(tables.media).values({ filename: 'deel.jpg', storageKey: 'media/2026/10/deel.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'Delen' }).returning()
    const page = await createPage(admin(), { title: 'Over', slug: 'over', seo: { image: { mediaId: image!.id }, noindex: true } })
    // An API or AI call that only sets the SEO title keeps the social image and noindex.
    const updated = await updatePageMeta(admin(), page.id, { seo: { title: 'Over ons' } })
    expect(updated.seo).toMatchObject({ title: 'Over ons', image: { mediaId: image!.id }, noindex: true })
    expect((await updatePageMeta(admin(), page.id, { seo: { noindex: false, image: null } })).seo).toMatchObject({ title: 'Over ons', image: null, noindex: false })
  })

  it('restores versions and refuses to delete linked pages', async () => {
    const target = await createPage(admin(), { title: 'Target', slug: 'target', content: [hero('h1', 'One')] })
    const two = await saveDraft(admin(), target.id, { content: [hero('h1', 'Two')], baseVersionId: target.draft!.id })
    const restored = await restorePageVersion(admin(), target.id, target.draft!.id, { baseVersionId: two.id })
    expect(blockView(restored.content)[0]!.props.headline).toBe('One')
    expect(restored.note).toMatch(/^Restored from /)

    const nav = await getSingleton(admin(), 'navigation')
    await saveEntry(admin(), 'navigation', '1', {
      data: { items: [{ label: 'Target', link: { kind: 'entry', collection: 'pages', id: target.id }, children: [] }] },
      baseVersionId: nav.meta.latestVersionId
    })
    const error = await expectCode(deletePage(admin(), target.id), 'CONFLICT')
    expect(error.message).toContain('Navigation')
  })

  it('reads the published layout in its public shape', async () => {
    expect(await getPublishedLayout(admin(), 'footer')).toEqual({ columns: [], social: [], copyright: '' })

    const content = {
      columns: [{ title: 'Company', links: [{ label: 'Jobs', link: { kind: 'url', url: '/jobs', newTab: false } }] }],
      social: [{ platform: 'github', url: 'https://github.com/shadehq-dev' }],
      copyright: '© {year} SHADE'
    }
    const footer = await saveEntry(admin(), 'footer', '1', { data: content, baseVersionId: null })
    expect(await getPublishedLayout(admin(), 'footer')).toEqual({ columns: [], social: [], copyright: '' })
    await publishEntry(admin(), 'footer', '1', { versionId: footer.meta.latestVersionId! })
    expect(await getPublishedLayout(admin(), 'footer')).toEqual(content)

    const navigation = await saveEntry(admin(), 'navigation', '1', { data: { items: [] }, baseVersionId: null })
    await publishEntry(admin(), 'navigation', '1', { versionId: navigation.meta.latestVersionId! })
    expect(await getPublishedLayout(admin(), 'navigation')).toEqual({ items: [], cta: null })

    // The whole shape, dropdown items and the button included: the collection definition still matches the public
    // `NavigationContent` the site reads (decision 0008).
    const link = (url: string) => ({ kind: 'url', url, newTab: false })
    const menu = {
      items: [
        { label: 'Diensten', link: link('/diensten'), children: [{ label: 'Advies', link: link('/diensten/advies') }, { label: 'Bouw', link: link('/diensten/bouw') }] },
        { label: 'Contact', link: link('/contact'), children: [] }
      ],
      cta: { label: 'Afspraak maken', link: link('/afspraak') }
    }
    const full = await saveEntry(admin(), 'navigation', '1', { data: menu, baseVersionId: navigation.meta.latestVersionId })
    await publishEntry(admin(), 'navigation', '1', { versionId: full.meta.latestVersionId! })
    expect(await getPublishedLayout(admin(), 'navigation')).toEqual(menu)
    await expectCode(getPublishedLayout(admin(), 'sidebar' as 'footer'), 'VALIDATION')
  })

  it('lets AI users edit drafts but never publish, and runs hooks with the caller\'s own role', async () => {
    const ai = await createUser(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    const page = await createPage(as(ai), { title: 'AI page', slug: 'ai' })
    await saveDraft(as(ai), page.id, { content: [hero('h1', 'By AI')], baseVersionId: page.draft!.id })
    await expectCode(publishPage(as(ai), page.id, {}), 'FORBIDDEN')
    await expectCode(deletePage(as(ai), page.id), 'FORBIDDEN')
    expect(hooks.length).toBeGreaterThan(0)
    expect(hooks.every(hook => hook.role === 'ai')).toBe(true)
    // The same rights on the generic collection routes (`collections.pages.*`): drafts, never publishing.
    await expectCode(publishEntry(as(ai), 'pages', page.id, {}), 'FORBIDDEN')
  })

  // Importing the whole package is slow while other test files run in parallel: a longer timeout.
  it('keeps the unchecked entry functions out of the package exports', async () => {
    const core = await import('../../../exports/core')
    expect('uncheckedEntries' in core).toBe(false)
    expect('facadeContext' in core).toBe(false)
  }, 30_000)
})
