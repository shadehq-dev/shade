import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { roleGrants } from '../../../../kernel/permissions.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { PAGES, POSTS, createPage, getPage, loadEntryProbe, publishPage, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, getEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { publishMany } from '../../../../features/entries/server/publish-many.ts'
import { createCustomRole } from '../../../../features/team/server/roles.ts'
import { createTeamMember } from '../../../../features/team/server/team.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/** Publishing several entries at once (E4 point 1): all or nothing, the failures named by their keys. */
describe('publishMany', () => {
  let test: TestDatabase
  let rebuilds: string[]

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    rebuilds = []
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: (reason: string) => void rebuilds.push(reason), flush: async () => {} }
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  let eva: ServiceContext
  beforeEach(async () => {
    const user = await createTeamMember(system(), { email: 'eva@example.test', name: 'Eva', role: 'editor', password: 'a-long-enough-password' })
    eva = context({ id: user.id, role: 'editor', name: 'Eva' })
  })

  it('publishes the kept version and unpublishes, skipping what is in the wanted state, around the caller\'s own work', async () => {
    const sale = await createPage(eva, { title: 'Sale', slug: 'sale' })
    const kept = sale.draft!.id
    await saveEntry(eva, PAGES, sale.id, { data: { ...sale.data, title: 'Sale, edited later' }, baseVersionId: kept })
    const old = await createPage(eva, { title: 'Old', slug: 'old' })
    await publishPage(eva, old.id, {})
    const live = await createPage(eva, { title: 'Live', slug: 'live' })
    await publishPage(eva, live.id, {})
    rebuilds = []

    const steps: string[] = []
    await publishMany(eva, [
      { key: 'a', collection: PAGES, id: sale.id, action: 'publish', versionId: kept },
      { key: 'b', collection: PAGES, id: old.id, action: 'unpublish' },
      { key: 'c', collection: PAGES, id: live.id, action: 'publish' }
    ], {
      note: 'Spring',
      around: async (_tx, publish) => {
        steps.push('before')
        await publish()
        steps.push('after')
        // Rebuilds wait for the commit.
        expect(rebuilds).toEqual([])
      }
    })
    expect(steps).toEqual(['before', 'after'])
    const published = await getEntry(eva, PAGES, sale.id)
    expect(published.meta.publishedVersionId).toBe(kept)
    expect((await getPage(eva, old.id)).status).toBe('draft')
    expect((await getPage(eva, live.id)).status).toBe('published')
  })

  it('publishes nothing when one item fails, with one issue per failing item by its key', async () => {
    // May publish pages, not posts.
    await createCustomRole(system(), { key: 'page-publisher', name: 'Page publisher', grants: roleGrants({ actions: ['content.read', 'collections.entry-probe-pages.read', 'collections.entry-probe-pages.update', 'collections.entry-probe-pages.publish', 'collections.entry-probe-posts.read'] }) })
    const pia = await createTeamMember(system(), { email: 'pia@example.test', name: 'Pia', role: 'editor', customRole: 'page-publisher', password: 'a-long-enough-password' })
    const asPia = context({ id: pia.id, role: 'editor', name: 'Pia', customRole: 'page-publisher' })
    const page = await createPage(eva, { title: 'Opening', slug: 'opening' })
    const news = await createEntry(eva, POSTS, { data: { title: 'Opening news', slug: 'opening-news', date: '2026-12-01' } })
    rebuilds = []

    let after = false
    const error = await publishMany(asPia, [
      { key: 'page', collection: PAGES, id: page.id, action: 'publish' },
      { key: 'news', collection: POSTS, id: news.id, action: 'publish' },
      { key: 'missing', collection: PAGES, id: '00000000-0000-4000-8000-000000000000', action: 'publish' }
    ], {
      around: async (_tx, publish) => {
        await publish()
        after = true
      }
    }).catch((cause: unknown) => cause)
    expect(error).toMatchObject({ code: 'VALIDATION', key: 'entries.errors.nothingPublished' })
    const issues = (error as { issues: { path: string, message: string }[] }).issues
    expect(issues.map(issue => issue.path)).toEqual(['news', 'missing'])
    expect(issues[0]!.message).toMatch(/^Opening news: .*collections\.entry-probe-posts\.publish/)
    expect(after).toBe(false)
    expect((await getPage(eva, page.id)).status).toBe('draft')
    expect(rebuilds).toEqual([])
  })

  it('refuses two items with one key', async () => {
    const page = await createPage(eva, { title: 'Twice', slug: 'twice' })
    const item = { key: 'same', collection: PAGES, id: page.id, action: 'publish' as const }
    await expect(publishMany(eva, [item, item])).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await getPage(eva, page.id)).status).toBe('draft')
  })
})
