import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { getPinnedPages, setPinnedPages } from '../../../../../modules/team/team/server/pinned-pages.ts'
import { MAX_PINNED_PAGES } from '../../../../../modules/team/team/shared/pinned-pages.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

describe('a team member\'s pinned pages', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    resetPermissions()
    await test.drop()
  })

  const member = async (role: 'admin' | 'editor'): Promise<ServiceContext> => {
    const [row] = await test.owner.insert(tables.teamMembers).values({ email: `${role}@example.com`, name: role, role }).returning()
    return testContext(test.db, { actor: { ...testActor(role, role), id: row!.id } })
  }
  const expectCode = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code })

  it('starts empty and keeps the order they were saved in, per member', async () => {
    const admin = await member('admin')
    const editor = await member('editor')
    expect(await getPinnedPages(editor)).toEqual({ paths: [] })
    expect(await setPinnedPages(editor, { paths: ['/orders', '/collections/posts', '/modules/shop/stock'] })).toEqual({ paths: ['/orders', '/collections/posts', '/modules/shop/stock'] })
    expect(await getPinnedPages(editor)).toEqual({ paths: ['/orders', '/collections/posts', '/modules/shop/stock'] })
    expect(await getPinnedPages(admin)).toEqual({ paths: [] })
    expect(await setPinnedPages(editor, { paths: [] })).toEqual({ paths: [] })
  })

  it('refuses a page twice, more than the cap and anything that is not an admin path', async () => {
    const editor = await member('editor')
    await expectCode(setPinnedPages(editor, { paths: ['/orders', '/orders'] }), 'VALIDATION')
    const many = Array.from({ length: MAX_PINNED_PAGES + 1 }, (_, index) => `/page-${index}`)
    await expectCode(setPinnedPages(editor, { paths: many }), 'VALIDATION')
    expect((await setPinnedPages(editor, { paths: many.slice(0, MAX_PINNED_PAGES) })).paths).toHaveLength(MAX_PINNED_PAGES)
    for (const bad of ['orders', '//evil.example', 'https://evil.example', '/a/../b', '/a/./b', '/orders?x=1', '/orders#top', '/', '']) {
      await expectCode(setPinnedPages(editor, { paths: [bad] }), 'VALIDATION')
    }
  })

  it('needs a signed-in team member', async () => {
    const anonymous = testContext(test.db, { actor: null })
    await expectCode(getPinnedPages(anonymous), 'UNAUTHORIZED')
    await expectCode(setPinnedPages(anonymous, { paths: [] }), 'UNAUTHORIZED')
  })
})
