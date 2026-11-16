import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { validatePlugin } from '../../../../kernel/plugins/loader.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, deleteEntry, getEntry, publishEntry, saveEntry, unpublishEntry } from '../../../../features/entries/server/collections.ts'
import { followPublicPaths, type AddressMove } from '../../../../features/paths/server/moves.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { hasAddresses, hasPublicAddress, isSitePath } from '../../../../features/paths/server/index.ts'
import { contextBeforeQuery, hold, waitingOrSettled } from '../../../testing/interleave.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * The paths feature part and moved addresses (decision 0013): a plugin's address sources say where entries live while it is
 * on; after a publish core compares where they are with where they were, remembers it, and tells the plugins
 * (`onAddressesMoved`), whose redirects follow. The entry-probe fixture gives its pages an address at their slug.
 */

const heard: { moves: AddressMove[], live: string[] }[] = []
const listener = definePlugin({
  name: 'listener',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: hears moved addresses',
  hooks: { onAddressesMoved: async (_ctx, payload) => void heard.push(payload as never) }
})

describe('the paths slot (static)', () => {
  const plugin = (paths: unknown) => definePlugin({ name: 'mapper', version: '0.1.0', shade: '*', description: 'Test only', paths: paths as never })
  const source = (name: string) => ({ name, covers: () => true, list: async () => [] })

  it('takes address sources in the plugin\'s namespace and item paths, nothing else', () => {
    expect(() => validatePlugin(plugin({ addresses: [source('mapper.pages')], itemPaths: async () => null }))).not.toThrow()
    expect(() => validatePlugin(plugin({ addresses: [source('pages')] }))).toThrow('address source "pages" must start with "mapper."')
    expect(() => validatePlugin(plugin({ addresses: [{ name: 'mapper.x' }] }))).toThrow(/needs covers and list/)
    expect(() => validatePlugin(plugin({ addresses: [source('mapper.a'), source('mapper.a')] }))).toThrow(/declared twice/)
    expect(() => validatePlugin(plugin({ redirects: [] }))).toThrow('paths.redirects is not a part SHADE knows')
    expect(() => validatePlugin(plugin({ itemPaths: 'posts' }))).toThrow(/itemPaths must be a function/)
  })
})

describe.skipIf(!TEST_DATABASE_URL)('moved addresses', () => {
  let test: TestDatabase
  let hooks: ServiceContext['hooks']

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    heard.length = 0
    hooks = (await loadEntryProbe(test.db, { plugins: [listener] })).hooks
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks
  })
  // Paths hear publishes and deletions durably, and the plugins hear the moves the same way (decision 0051): the
  // deliveries run as the worker would run them, round after round while one writes more.
  const deliver = async () => {
    for (let round = 0; round < 5 && (await runQueuedJobs(admin())).length; round++);
  }
  const rename = async (id: string, slug: string) => {
    const current = await getEntry(admin(), PAGES, id)
    await saveEntry(admin(), PAGES, id, { data: { ...current.data, slug }, baseVersionId: current.meta.latestVersionId })
    await publishEntry(admin(), PAGES, id, {})
    await deliver()
  }

  it('tells each move once when two publishes follow the addresses at the same time (codebase review F4)', async () => {
    for (const slug of ['een', 'twee']) {
      const page = await createEntry(admin(), PAGES, { data: { title: slug, slug } })
      await publishEntry(admin(), PAGES, page.id, {})
    }
    // As if neither publish had followed yet: both find the same two pages new.
    await test.db.delete(tables.publicPaths)
    heard.length = 0
    // Both transactions begin before either reads what is stored.
    let begun = 0
    let bothBegun!: () => void
    const barrier = new Promise<void>(resolve => (bothBegun = resolve))
    const db = Object.create(test.db, {
      transaction: { value: (run: (tx: unknown) => Promise<unknown>, config?: unknown) => test.db.transaction(async (tx) => {
        if (++begun === 2) bothBegun()
        await barrier
        return run(tx)
      }, config as never) }
    }) as typeof test.db
    const racing = () => Object.create(admin(), { db: { value: db } }) as ServiceContext
    const runs = await Promise.all([followPublicPaths(racing()), followPublicPaths(racing())])
    expect(runs.flat().map(move => move.to).sort()).toEqual(['/een', '/twee'])
    await deliver()
    expect(heard.flatMap(told => told.moves)).toHaveLength(2)
    expect(await test.db.$count(tables.publicPaths)).toBe(2)
  })

  it('forgets a deleted entry\'s address also while a publish follows the addresses (concurrency pass)', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Weg', slug: 'weg' } })
    await publishEntry(admin(), PAGES, page.id, {})
    await deliver()
    expect(await hasPublicAddress(test.db, page.id)).toBe(true)
    // As if it was somewhere else before: the follow has the page's address to store (it stores only what changed).
    await test.db.update(tables.publicPaths).set({ path: '/oud' })
    // A follow read the addresses (the page still among them) and is held before it stores them; the page is deleted.
    const held = hold()
    const following = followPublicPaths(contextBeforeQuery(admin(), 'insert', tables.publicPaths, held.wait))
    await held.reached
    const deleting = deleteEntry(admin(), PAGES, page.id)
    await waitingOrSettled(test.db, deleting)
    held.release()
    await Promise.all([following, deleting])
    await deliver()
    expect(await hasPublicAddress(test.db, page.id)).toBe(false)
  })

  it('tells the plugins where published entries moved, and remembers where they are', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(admin(), PAGES, page.id, {})
    await deliver()
    expect(heard).toEqual([{ moves: [{ collection: PAGES, id: page.id, locale: 'nl', title: 'Over ons', from: null, to: '/over-ons' }], live: ['/over-ons'] }])

    // Published again where it was: nothing moved, nothing told.
    await publishEntry(admin(), PAGES, page.id, {})
    await deliver()
    expect(heard).toHaveLength(1)

    await rename(page.id, 'wie-we-zijn')
    expect(heard[1]!.moves).toEqual([{ collection: PAGES, id: page.id, locale: 'nl', title: 'Over ons', from: '/over-ons', to: '/wie-we-zijn' }])
    expect(await isSitePath(test.db, '/wie-we-zijn')).toBe(true)
    expect(await isSitePath(test.db, '/over-ons')).toBe(false)

    expect(await hasPublicAddress(test.db, page.id)).toBe(true)
    expect(await hasPublicAddress(test.db, page.id.toUpperCase())).toBe(true)

    // Offline, it keeps its last path, so republishing it under another slug is a move too.
    await unpublishEntry(admin(), PAGES, page.id)
    await rename(page.id, 'team')
    expect(heard[2]!.moves).toMatchObject([{ from: '/wie-we-zijn', to: '/team' }])

    // Deleted, it is forgotten.
    await unpublishEntry(admin(), PAGES, page.id)
    await deleteEntry(admin(), PAGES, page.id)
    await deliver()
    expect(await test.db.$count(tables.publicPaths)).toBe(0)
    expect(await hasPublicAddress(test.db, page.id)).toBe(false)
  })

  // Every publish follows every address: rewriting them all took about 1.5 s of a publish's 5 s with 10,000 addresses,
  // and left as many dead rows (performance review, 14 November 2026).
  it('stores only the addresses that changed, leaving the others\' rows as they are', async () => {
    const rowVersions = async () => new Map((await test.db.execute<{ path: string, xmin: string }>(sql`select path, xmin::text from public_paths`)).map(row => [row.path, row.xmin]))
    const first = await createEntry(admin(), PAGES, { data: { title: 'Een', slug: 'een' } })
    await publishEntry(admin(), PAGES, first.id, {})
    await deliver()
    const before = await rowVersions()
    const second = await createEntry(admin(), PAGES, { data: { title: 'Twee', slug: 'twee' } })
    await publishEntry(admin(), PAGES, second.id, {})
    await deliver()
    await rename(first.id, 'eerste')
    const after = await rowVersions()
    expect([...after.keys()].sort()).toEqual(['/eerste', '/twee'])
    expect(after.get('/eerste')).not.toBe(before.get('/een'))
    const twee = after.get('/twee')
    await publishEntry(admin(), PAGES, first.id, {})
    await deliver()
    expect((await rowVersions()).get('/twee')).toBe(twee)
  })

  it('says an entry has no public address for anything that is not an id, wildcards included', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(admin(), PAGES, page.id, {})
    for (const id of ['%', '_', '', `${page.id.slice(0, 8)}%`, 'not-an-id']) expect(await hasPublicAddress(test.db, id)).toBe(false)
  })

  it('counts a plugin\'s sources only while the plugin is on', async () => {
    expect(hasAddresses(PAGES)).toBe(true)
    expect(hasAddresses('forms')).toBe(false)
    setPluginSwitch(['entry-probe', 'listener'], ['listener'])
    expect(hasAddresses(PAGES)).toBe(false)
  })
})
