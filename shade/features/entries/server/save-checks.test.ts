import '../../../blocks'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pluginOfContext, type ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { definePlugin } from '../../../platform/plugins/define'
import { validatePlugin } from '../../../platform/plugins/loader'
import { loadEntryProbe, PAGES, POSTS, resetEntryProbe } from '../../../platform/plugins/fixtures/entry-probe/testing'
import { entryProbePosts } from '../../../platform/plugins/fixtures/entry-probe/server/collections.generated.sql'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createEntry, getEntry, publishEntry, restoreEntryVersion, saveEntry } from './collections'
import type { PublishCheck } from './publish-checks'
import type { SaveCheck } from './save-checks'

/*
 * A plugin's save checks on its own collections (the `saveChecks` slot, decision 0059): every write path runs them in
 * its transaction before writing, with the saving caller's context; issues refuse the save, and what a check tidies
 * in the transaction is undone with a save that fails.
 */

describe('the saveChecks slot (static)', () => {
  it('takes checks on the plugin\'s own collections only', () => {
    const check: SaveCheck = async () => []
    const plugin = (saveChecks: unknown) => definePlugin({ name: 'checker', version: '0.1.0', shade: '*', description: 'Test only', saveChecks: saveChecks as never })
    expect(() => validatePlugin(plugin({ forms: check }))).toThrow('save check on "forms" must be on one of the plugin\'s own collections')
    expect(() => validatePlugin({ ...plugin({}), collections: [{ slug: 'checker-items' } as never], db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'checker-items': {} } } as never, saveChecks: { 'checker-items': 'no' } as never }))
      .toThrow('save check on "checker-items" must be a function (tx, entry, ctx)')
  })
})

describe.skipIf(!TEST_DATABASE_URL)('save checks', () => {
  let test: TestDatabase
  const seen: { id: string | null, title: unknown, actor: string | undefined, plugin: string | null }[] = []
  const published: { id: string, actor: string | undefined, plugin: string | null }[] = []

  /** Refuses the slug "taken" (issues name a field; core puts them under `data.`); on every save, tidies a post (a write in the save's transaction). */
  const check: SaveCheck = async (tx, entry, ctx) => {
    seen.push({ id: entry.id, title: entry.data.title, actor: ctx.actor?.name, plugin: pluginOfContext(ctx) })
    await tx.update(entryProbePosts).set({ title: 'Tidied' }).where(eq(entryProbePosts.slug, 'tidy-me'))
    return entry.data.slug === 'taken' ? [{ path: 'slug', message: 'This slug is taken' }] : []
  }
  /** Records who publishes, and as which plugin's code. */
  const publishCheck: PublishCheck = async (_tx, entry, ctx) => {
    published.push({ id: entry.id, actor: ctx.actor?.name, plugin: pluginOfContext(ctx) })
    return []
  }

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    seen.length = 0
    published.length = 0
    await loadEntryProbe(test.db, { extend: { saveChecks: { [PAGES]: check }, publishChecks: { [PAGES]: publishCheck } } })
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (name: string): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  it('runs on create, save and restore, with the caller\'s context, and refuses with its issues', async () => {
    // Core's own context, as the entry routes give it: the check still runs as its plugin's code (asPlugin), with the caller's actor.
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: [] } })
    const saved = await saveEntry(context('Bob'), PAGES, page.id, { data: { ...page.data, title: 'Wie we zijn' }, baseVersionId: page.meta.latestVersionId })
    await restoreEntryVersion(context('Cas'), PAGES, page.id, page.meta.latestVersionId!, { baseVersionId: saved.meta.latestVersionId })
    expect(seen).toEqual([
      { id: null, title: 'Over ons', actor: 'Ann', plugin: 'entry-probe' },
      { id: page.id, title: 'Wie we zijn', actor: 'Bob', plugin: 'entry-probe' },
      { id: page.id, title: 'Over ons', actor: 'Cas', plugin: 'entry-probe' }
    ])
    const current = await getEntry(context('Ann'), PAGES, page.id)
    await expect(saveEntry(context('Ann'), PAGES, page.id, { data: { ...current.data, slug: 'taken' }, baseVersionId: current.meta.latestVersionId }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.slug', message: 'This slug is taken' }] })
    // Not on the plugin's other collections.
    await createEntry(context('Ann'), POSTS, { data: { title: 'Nieuws', slug: 'taken' } })
    expect(seen).toHaveLength(4)
  })

  it('runs a publish check as its plugin\'s code too, with the caller\'s actor, from core\'s context', async () => {
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: [] } })
    await publishEntry(context('Dee'), PAGES, page.id, {})
    expect(published).toEqual([{ id: page.id, actor: 'Dee', plugin: 'entry-probe' }])
  })

  it('undoes what a check wrote when the save is refused', async () => {
    await createEntry(context('Ann'), POSTS, { data: { title: 'Untouched', slug: 'tidy-me' } })
    await expect(createEntry(context('Ann'), PAGES, { data: { title: 'X', slug: 'taken', content: [] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await test.db.select().from(entryProbePosts))[0]!.title).toBe('Untouched')
    await createEntry(context('Ann'), PAGES, { data: { title: 'Y', slug: 'free', content: [] } })
    expect((await test.db.select().from(entryProbePosts))[0]!.title).toBe('Tidied')
  })
})
