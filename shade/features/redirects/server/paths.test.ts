import '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createEntry, getEntry, publishEntry, saveEntry, unpublishEntry } from '../../entries/server/collections'
import { createLocalStorage } from '../../media/server/storage'
import { createPage, publishPage, updatePageMeta } from '../../pages/server/pages'
import { listPublicRedirects } from './redirects'
// Moved addresses redirect through the moved-address check, which listens to entries (loaded by the API's core entry).
import { isSitePath } from './paths'

describe.skipIf(!TEST_DATABASE_URL)('redirects for moved addresses', () => {
  let test: TestDatabase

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
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    storage: createLocalStorage({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const redirects = async () => (await listPublicRedirects(admin())).map(redirect => `${redirect.from} → ${redirect.to}`).sort()

  const latest = async (collection: string, id: string) => (await getEntry(admin(), collection, id)).meta.latestVersionId

  /** Saves a page's English text and publishes it. */
  async function translate(id: string, data: Record<string, unknown>) {
    await saveEntry(admin(), 'pages', id, { data, baseVersionId: await latest('pages', id), locale: 'en' })
    await publishPage(admin(), id, {})
  }

  /** Saves a post's fields and publishes it. */
  async function republish(id: string, data: Record<string, unknown>) {
    await saveEntry(admin(), 'posts', id, { data, baseVersionId: await latest('posts', id) })
    await publishEntry(admin(), 'posts', id, {})
  }

  it('knows the site\'s addresses: every path until the first publish, then only the published ones', async () => {
    expect(await isSitePath(test.db, '/made-up')).toBe(true)
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons' })
    await publishPage(admin(), page.id, {})
    expect(await isSitePath(test.db, '/over-ons')).toBe(true)
    expect(await isSitePath(test.db, '/made-up')).toBe(false)
  })

  it('redirects a translated slug that changed, in its language', async () => {
    const about = await createPage(admin(), { title: 'Over ons', slug: 'over-ons' })
    await translate(about.id, { title: 'About us', slug: 'about-us' })
    expect(await redirects()).toEqual([])

    await translate(about.id, { slug: 'about' })
    expect(await redirects()).toEqual(['/en/about-us → /en/about'])
    // Back again: the path is a page again, and the redirect turns around without a chain.
    await translate(about.id, { slug: 'about-us' })
    expect(await redirects()).toEqual(['/en/about → /en/about-us'])
  })

  it('redirects posts whose slug or address changed, also when republished later', async () => {
    const template = await createEntry(admin(), 'pages', { data: { title: 'Bericht', slug: 'sjabloon', templateFor: 'posts', itemPath: 'nieuws', content: [] } })
    await publishPage(admin(), template.id, {})
    const post = await createEntry(admin(), 'posts', { data: { title: 'Open dag', slug: 'open-dag' } })
    await publishEntry(admin(), 'posts', post.id, {})

    await republish(post.id, { title: 'Open dag', slug: 'open-dag-2026' })
    expect(await redirects()).toEqual(['/en/nieuws/open-dag → /en/nieuws/open-dag-2026', '/nieuws/open-dag → /nieuws/open-dag-2026'])
    expect((await test.db.select().from(tables.redirects)).map(row => row.source)).toEqual(['item', 'item'])

    // The template's address changes: every post follows, earlier redirects point at the new address.
    await updatePageMeta(admin(), template.id, { template: { collection: 'posts', path: 'blog' } })
    expect(await redirects()).toContain('/nieuws/open-dag → /blog/open-dag-2026')
    expect(await redirects()).toContain('/nieuws/open-dag-2026 → /blog/open-dag-2026')

    // Offline, then back under another slug.
    await unpublishEntry(admin(), 'posts', post.id)
    await republish(post.id, { title: 'Open dag', slug: 'opendag' })
    expect(await redirects()).toContain('/blog/open-dag-2026 → /blog/opendag')
  })
})
