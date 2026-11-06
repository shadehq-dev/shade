import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing'
import { noopHooks } from '../../../../kernel/hooks'
import { loadEntryProbe, PAGES, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit'
import { createLocalFiles } from '../../../../features/media/server/files'
// Links resolve to paths through the address sources (decision 0013), as in the API.
import '../../../../features/paths/server'
import { createEntry, deleteEntry, getPublicEntry, publishEntry } from '../../../../features/entries/server/collections'
import { registerTreeComponents, unregisterTreeComponents } from '../../../../features/entries/server/tree-components'

/*
 * Links point at an entry of any collection with an address, by collection and id, without a foreign key (cleanup
 * step 4): a page, or a post's item page, wherever an address source (a plugin's, decision 0013) gives them an
 * address. The reference checks refuse what cannot be linked and protect what is.
 */
describe.skipIf(!TEST_DATABASE_URL)('links to entries', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    files: createLocalFiles({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  // A tree holds a link to an entry as a component's link property: the pages here take a `cta` with one.
  beforeEach(() => registerTreeComponents(PAGES, async () => name => (name === 'cta' ? { props: { link: { type: 'link' } }, slots: {} } : undefined)))
  afterEach(() => unregisterTreeComponents(PAGES))
  const cta = (link: unknown) => ({ version: 2, nodes: [{ id: 'cta', type: 'component', component: 'cta', props: { link: { kind: 'literal', value: link } } }] })

  it('links to a post’s item page, resolved to its path on the site, and keeps the post from being deleted', async () => {
    const post = await createEntry(admin(), POSTS, { data: { title: 'Open dag', slug: 'open-dag', date: '2026-10-01' } })
    await publishEntry(admin(), POSTS, post.id, {})

    const home = await createEntry(admin(), PAGES, { data: { title: 'Home', slug: '', content: cta({ kind: 'entry', collection: POSTS, id: post.id, newTab: false }) } })
    await publishEntry(admin(), PAGES, home.id, {})
    // The fixture's address source puts posts at /posts/<slug>.
    expect((await getPublicEntry(admin(), PAGES, home.id)).links).toEqual({ [post.id]: '/posts/open-dag' })

    await expect(deleteEntry(admin(), POSTS, post.id)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('Page "Home"') })
  })

  it('refuses a link to an entry that is gone, or of a collection without addresses', async () => {
    const gone = '00000000-0000-4000-8000-000000000000'
    await expect(createEntry(admin(), PAGES, { data: { title: 'A', slug: 'a', content: cta({ kind: 'entry', collection: PAGES, id: gone, newTab: false }) } }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.content.nodes.0.props.link.value', message: 'The linked page no longer exists' }] })
    const form = await createEntry(admin(), 'forms', { data: { title: 'Contact' } })
    await expect(createEntry(admin(), PAGES, { data: { title: 'B', slug: 'b', content: cta({ kind: 'entry', collection: 'forms', id: form.id, newTab: false }) } }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.content.nodes.0.props.link.value', message: 'Entries of "forms" have no address to link to' }] })
  })
})
