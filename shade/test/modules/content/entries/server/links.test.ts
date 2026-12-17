import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { CARDS, loadEntryProbe, PAGES, POSTS, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
// Links resolve to paths through the address sources (decision 0012), as in the API.
import '../../../../../modules/content/paths/server/index.ts'
import { createEntry, deleteEntry, getPublicEntry, publishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

/*
 * Links point at an entry of any collection with an address, by collection and id, without a foreign key (cleanup
 * step 4): a page, or a post's item page, wherever an address source (a module's, decision 0012) gives them an
 * address. The reference checks refuse what cannot be linked and protect what is.
 */
describe('links to entries', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    files: createLocalFiles({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} }
  })

  // A json field's value holds a link to an entry wherever it stands: here a tree's component property.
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
    const card = await createEntry(admin(), CARDS, { data: { title: 'Contact' } })
    await expect(createEntry(admin(), PAGES, { data: { title: 'B', slug: 'b', content: cta({ kind: 'entry', collection: CARDS, id: card.id, newTab: false }) } }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.content.nodes.0.props.link.value', message: 'Entries of "entry-probe-cards" have no address to link to' }] })
  })
})
