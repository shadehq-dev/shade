import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Actor } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { setCustomRoles } from '../../../../kernel/permissions.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { createEntry, deleteEntry } from '../../../../features/entries/server/collections.ts'
import { editedLately } from '../../../../features/dashboard/server/edited-lately.ts'
import { createPage, loadEntryProbe, POSTS, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

/*
 * Core's dashboard module "Edited lately" (decision 0009 point 22.1): the ten entries changed last, everyone's, that the
 * viewer may open, with who changed each and when; never one in the trash, never a collection the viewer may not read.
 */

describe.skipIf(!TEST_DATABASE_URL)('edited lately (decision 0009 point 22.1)', () => {
  let test: TestDatabase
  let adminId = ''
  let olaId = ''
  const posts: string[] = []
  let page = ''

  const withActor = (actor: Actor | null): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'api',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })
  const admin = () => withActor({ id: adminId, role: 'admin', name: 'Admin' })
  const ola = () => withActor({ id: olaId, role: 'admin', name: 'Ola' })

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    const rows = await test.db.insert(tables.teamMembers).values([
      { email: 'admin@example.org', name: 'Admin', role: 'admin' },
      { email: 'ola@example.org', name: 'Ola', role: 'admin' }
    ]).returning()
    adminId = rows[0]!.id
    olaId = rows[1]!.id
    for (let index = 0; index < 11; index++) posts.push((await createEntry(admin(), POSTS, { data: { title: `Bericht ${index}`, slug: `bericht-${index}` } })).id)
    page = (await createPage(ola(), { title: 'Over ons', slug: 'over-ons' })).id
    // The newest post goes to the trash: it is left out.
    await deleteEntry(admin(), POSTS, posts[10]!)
  })
  afterAll(async () => {
    setCustomRoles([])
    resetEntryProbe()
    await test.drop()
  })

  it('lists the ten entries changed last, everyone\'s, newest first, each with who changed it and when; none in the trash', async () => {
    const items = await editedLately(admin())
    expect(items).toHaveLength(10)
    expect(items[0]).toEqual({ collection: PAGES, id: page, title: 'Over ons', updatedAt: expect.any(String), updatedBy: { id: olaId, name: 'Ola' } })
    expect(items.slice(1).map(item => item.title)).toEqual(['Bericht 9', 'Bericht 8', 'Bericht 7', 'Bericht 6', 'Bericht 5', 'Bericht 4', 'Bericht 3', 'Bericht 2', 'Bericht 1'])
    expect(items[1]).toMatchObject({ collection: POSTS, id: posts[9], updatedBy: { id: adminId, name: 'Admin' } })
    expect(items.map(item => item.id)).not.toContain(posts[10])
    const times = items.map(item => Date.parse(item.updatedAt))
    expect([...times].sort((a, b) => b - a)).toEqual(times)
  })

  it('leaves out the collections the viewer may not read, and shows only the title, which field rules never hide (decision 0006 point 16)', async () => {
    setCustomRoles([{ key: 'writer', actions: [`collections.${POSTS}.read`], fieldRules: { [POSTS]: { excerpt: 'hidden' } } }])
    const writer = withActor({ id: olaId, role: 'editor', name: 'Ola', customRole: 'writer' })
    const items = await editedLately(writer)
    expect(items.map(item => item.collection)).toEqual(Array(10).fill(POSTS))
    expect(Object.keys(items[0]!).sort()).toEqual(['collection', 'id', 'title', 'updatedAt', 'updatedBy'])
    // A role that may read nothing sees nothing.
    setCustomRoles([{ key: 'nobody', actions: [] }])
    expect(await editedLately(withActor({ id: olaId, role: 'editor', name: 'Ola', customRole: 'nobody' }))).toEqual([])
    setCustomRoles([])
  })

  it('is a team member\'s: a token gets FORBIDDEN', async () => {
    await expect(editedLately(withActor({ id: adminId, role: 'admin', name: 'token', readOnly: true }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
