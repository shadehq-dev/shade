import '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import * as tables from '../../../exports/tables'
import { createPage, deletePage, publishPage, unpublishPage, updatePageMeta } from '../../pages/server/pages'
import { createRedirect, deleteRedirect, listPublicRedirects, listRedirects } from './redirects'
// Moved addresses redirect through the moved-address check, which listens to entries (loaded by the API's core entry).
import './paths'

describe.skipIf(!TEST_DATABASE_URL)('redirects', () => {
  let test: TestDatabase
  let deploys: string[]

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
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' | 'ai' = 'admin'): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: reason => void deploys.push(reason), flush: async () => {} },
    hooks: noopHooks
  })
  const paths = async () => (await listPublicRedirects(context())).map(redirect => `${redirect.from} → ${redirect.to}`)

  it('adds, lists and removes redirects, normalising paths', async () => {
    const created = await createRedirect(context('editor'), { from: '/oud/', to: '/nieuw' })
    expect(created).toMatchObject({ from: '/oud', to: '/nieuw', status: 301, source: 'manual' })
    await createRedirect(context(), { from: '/actie', to: 'https://example.org/actie', status: 302 })
    expect((await listRedirects(context(), { search: 'actie' })).items).toMatchObject([{ from: '/actie', status: 302 }])
    expect(deploys).toHaveLength(2)

    await expect(createRedirect(context(), { from: 'zonder-slash', to: '/x' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createRedirect(context(), { from: '/a?b=1', to: '/x' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Written as visitors see it: a `%` code would break the site build.
    await expect(createRedirect(context(), { from: '/50%25-korting', to: '/x' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await createRedirect(context(), { from: '/café', to: '/x' })).toMatchObject({ from: '/café' })
    await expect(createRedirect(context(), { from: '/zelf', to: '/zelf' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createRedirect(context('ai'), { from: '/x', to: '/y' })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await deleteRedirect(context(), created.id)
    expect(await paths()).toEqual(['/actie → https://example.org/actie', '/café → /x'])
  })

  it('never makes chains or loops', async () => {
    await createRedirect(context(), { from: '/a', to: '/b' })
    await createRedirect(context(), { from: '/b', to: '/c' })
    expect(await paths()).toEqual(['/a → /c', '/b → /c'])
    await createRedirect(context(), { from: '/z', to: '/a' })
    expect(await paths()).toContain('/z → /c')
    await expect(createRedirect(context(), { from: '/c', to: '/b' })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('redirects the old path of a renamed page, and clears a redirect where a page now lives', async () => {
    const page = await createPage(context(), { title: 'Over ons', slug: 'over-ons' })
    await publishPage(context(), page.id, {})
    expect(await paths()).toEqual([])

    await updatePageMeta(context(), page.id, { slug: 'wie-we-zijn' })
    await publishPage(context(), page.id, {})
    expect((await listRedirects(context(), {})).items).toMatchObject([{ from: '/over-ons', to: '/wie-we-zijn', source: 'page' }])

    // Renaming back: the page lives at /over-ons again, which keeps no redirect.
    await updatePageMeta(context(), page.id, { slug: 'over-ons' })
    await publishPage(context(), page.id, {})
    expect(await paths()).toEqual(['/wie-we-zijn → /over-ons'])
  })

  it('refuses a hand-made redirect from the path of a published page', async () => {
    const page = await createPage(context(), { title: 'Contact', slug: 'contact' })
    await publishPage(context(), page.id, {})
    await expect(createRedirect(context(), { from: '/contact', to: '/elders' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'from' }] })
    // Unpublished, the path is free again.
    await unpublishPage(context(), page.id)
    expect(await createRedirect(context(), { from: '/contact', to: '/elders' })).toMatchObject({ from: '/contact' })
  })

  it('flags redirects whose target has no published page, and keeps them (decision 0012)', async () => {
    const page = await createPage(context(), { title: 'Nieuw', slug: 'nieuw' })
    await publishPage(context(), page.id, {})
    await createRedirect(context(), { from: '/oud', to: '/nieuw' })
    await createRedirect(context(), { from: '/typfout', to: '/bestaat-niet' })
    await createRedirect(context(), { from: '/extern', to: 'https://example.org/' })
    await createRedirect(context(), { from: '/mijn-account', to: '/account' })
    const offline = async () => Object.fromEntries((await listRedirects(context(), {})).items.map(redirect => [redirect.from, redirect.targetOffline]))
    expect(await offline()).toEqual({ '/oud': false, '/typfout': true, '/extern': false, '/mijn-account': false })

    await unpublishPage(context(), page.id)
    expect(await offline()).toMatchObject({ '/oud': true })
    expect(await paths()).toContain('/oud → /nieuw')
  })

  it('forgets where a deleted page was public', async () => {
    const page = await createPage(context(), { title: 'Weg', slug: 'weg' })
    await publishPage(context(), page.id, {})
    const keys = async () => (await test.db.select().from(tables.publicPaths)).map(row => row.key)
    expect(await keys()).toContain(`${page.id}:nl`)
    await unpublishPage(context(), page.id)
    await deletePage(context(), page.id)
    expect(await keys()).not.toContain(`${page.id}:nl`)
  })
})
