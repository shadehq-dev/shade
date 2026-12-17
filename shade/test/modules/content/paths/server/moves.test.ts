import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { MAIN_TENANT, scopedDb } from '../../../../../kernel/data/scoped.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { validateModule } from '../../../../../kernel/modules/loader.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { loadEntryProbe, NOTES, PAGES, POSTS, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { entryProbeNotes } from '../../../../testing/fixtures/modules/entry-probe/server/collections.generated.sql.ts'
import { probeAddresses } from '../../../../testing/fixtures/modules/entry-probe/server/addresses.ts'
import { createEntry, deleteEntry, getEntry, publishEntry, saveEntry, unpublishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { FOLLOW_EVERY_MS, followPublicPaths, type AddressMove } from '../../../../../modules/content/paths/server/moves.ts'
import { languagesOf, pathOf, publicAddresses, sourceAddresses, type PublishedAddress, type PublishedLanguages } from '../../../../../modules/content/paths/server/addresses.ts'
import { readSiteSettings } from '../../../../../modules/settings/settings/server/index.ts'
import { coreSchedules } from '../../../../../kernel/schedules/registry.ts'
import { purgeEntry } from '../../../../../modules/content/entries/server/trash.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { hasAddresses, hasPublicAddress, isSitePath } from '../../../../../modules/content/paths/server/index.ts'
import { advisoryLock } from '../../../../../kernel/db/locks.ts'
import { contextBeforeQuery, hold, waitingOrSettled } from '../../../../testing/interleave.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * The paths feature part and moved addresses (decision 0012): a module's address sources say where entries live while it is
 * on; after a publish core compares where they are with where they were, remembers it, and tells the modules
 * (`paths.addresses.moved`), whose redirects follow. The entry-probe fixture gives its pages an address at their slug.
 */

const heard: { moves: AddressMove[], live: string[] }[] = []
const listener = defineModule({
  name: 'listener',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: hears moved addresses',
  capabilities: { subscribe: {} },
  on: { 'paths.addresses.moved': async (_ctx, event) => void heard.push(event.data as never) }
})

/** A second module's source: its things at `/dingen/<slug>`, and one at `/gedeeld`, a path the pages may claim too. */
const things: PublishedAddress[] = []
const other = defineModule({
  name: 'other',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: gives addresses of its own',
  paths: { addresses: [{ name: 'other.things', covers: collection => collection === 'other-things', list: async (_ctx, languages) => things.filter(thing => [languages.default, ...languages.visible].includes(thing.locale)) }] }
})
const thing = (id: string, slug: string, locale = 'nl', languages: PublishedLanguages = { default: 'nl', visible: [] }): PublishedAddress => ({
  collection: 'other-things', id, locale, slug, path: pathOf(languages, locale, slug), title: `Ding ${id}`, noindex: true, publishedAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-02T10:00:00.000Z'
})

describe('the paths slot (static)', () => {
  const plugin = (paths: unknown) => defineModule({ name: 'mapper', version: '0.1.0', shade: '*', description: 'Test only', paths: paths as never })
  const source = (name: string) => ({ name, covers: () => true, list: async () => [] })

  it('takes address sources in the module\'s namespace and item paths, nothing else', () => {
    expect(() => validateModule(plugin({ addresses: [source('mapper.pages')], itemPaths: async () => null }))).not.toThrow()
    expect(() => validateModule(plugin({ addresses: [source('pages')] }))).toThrow('address source "pages" must start with "mapper."')
    expect(() => validateModule(plugin({ addresses: [{ name: 'mapper.x' }] }))).toThrow(/needs covers and list/)
    expect(() => validateModule(plugin({ addresses: [source('mapper.a'), source('mapper.a')] }))).toThrow(/declared twice/)
    expect(() => validateModule(plugin({ redirects: [] }))).toThrow('paths.redirects is not a part SHADE knows')
    expect(() => validateModule(plugin({ itemPaths: 'posts' }))).toThrow(/itemPaths must be a function/)
  })
})

/** A third module's source over the probe's notes, which have no drafts: each note at `/notities/<id>`. */
const noted = defineModule({
  name: 'noted',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: gives the notes addresses',
  paths: {
    addresses: [{
      name: 'noted.notes',
      covers: collection => collection === NOTES,
      // The notes are entry-probe's rows: read as their own module, as that module's address source would.
      list: async (ctx, languages) => (await scopedDb(ctx.db, { owner: 'package:entry-probe', tenant: MAIN_TENANT }).select().from(entryProbeNotes)).map(row => ({
        collection: NOTES, id: row.id, locale: languages.default, slug: `notities/${row.id}`, path: pathOf(languages, languages.default, `notities/${row.id}`), title: row.title, noindex: false, publishedAt: (row.createdAt ?? new Date(0)).toISOString(), updatedAt: (row.updatedAt ?? new Date(0)).toISOString()
      }))
    }]
  }
})

describe('moved addresses', () => {
  let test: TestDatabase

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    heard.length = 0
    await loadEntryProbe(test, { plugins: [listener] })
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db)
  // Paths hear publishes and deletions durably, and the modules hear the moves the same way (decision 0014): the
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
    await test.owner.delete(tables.publicPaths)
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
    expect(await test.owner.$count(tables.publicPaths)).toBe(2)
  })

  describe('a follow of every address', () => {
    /** Holds `paths.moves` as another follow would, until `release()`. */
    const holdingLock = async () => {
      const held = hold()
      const done = test.db.transaction(async (tx) => {
        await advisoryLock(tx, 'paths.moves')
        await held.wait()
      })
      await held.reached
      return { release: () => held.release(), done }
    }
    const settledWithin = async (running: Promise<unknown>) => Promise.race([running.then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 2000))])
    const pages = probeAddresses[0]!

    it('reads the addresses without the lock, and does not wait for it when none moved', async () => {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Een', slug: 'een' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      const lock = await holdingLock()
      try {
        await followPublicPaths(admin())
      } finally {
        lock.release()
        await lock.done
      }
    }, 10_000)

    it('still waits for the lock to store a move, and tells it once', async () => {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Een', slug: 'een' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      heard.length = 0
      const current = await getEntry(admin(), PAGES, page.id)
      await saveEntry(admin(), PAGES, page.id, { data: { ...current.data, slug: 'eerste' }, baseVersionId: current.meta.latestVersionId })
      await publishEntry(admin(), PAGES, page.id, {})
      const lock = await holdingLock()
      const following = followPublicPaths(admin())
      expect(await settledWithin(following)).toBe(false)
      lock.release()
      await lock.done
      expect(await following).toMatchObject([{ id: page.id, from: '/een', to: '/eerste' }])
      await deliver()
      expect(heard.flatMap(told => told.moves)).toHaveLength(1)
      expect((await test.owner.select().from(tables.publicPaths)).map(row => row.path)).toEqual(['/eerste'])
    })

    it('does not undo a move that was followed after its addresses were read, and ends as a serial run would', async () => {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Een', slug: 'een' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      heard.length = 0
      // The full follow reads the addresses (the page still at /een) and is held there; the page is renamed and followed.
      const held = hold()
      const original = pages.list.bind(pages)
      let first = true
      const list = vi.spyOn(pages, 'list').mockImplementation(async (ctx, languages) => {
        const read = await original(ctx, languages)
        if (first) {
          first = false
          await held.wait()
        }
        return read
      })
      try {
        const following = followPublicPaths(admin())
        await held.reached
        await rename(page.id, 'eerste')
        held.release()
        expect(await following).toEqual([])
      } finally {
        list.mockRestore()
      }
      await deliver()
      expect(heard.flatMap(told => told.moves).map(move => [move.from, move.to])).toEqual([['/een', '/eerste']])
      expect((await test.owner.select().from(tables.publicPaths)).map(row => row.path)).toEqual(['/eerste'])
      expect(await followPublicPaths(admin())).toEqual([])
    })

    it('returns nothing for a stale answer, and the rename committed meanwhile is followed once afterwards', async () => {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Een', slug: 'een' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      heard.length = 0
      const held = hold()
      const original = pages.list.bind(pages)
      let first = true
      const list = vi.spyOn(pages, 'list').mockImplementation(async (ctx, languages) => {
        const read = await original(ctx, languages)
        if (first) {
          first = false
          await held.wait()
        }
        return read
      })
      try {
        const following = followPublicPaths(admin())
        await held.reached
        // Committed, its follow not delivered yet.
        const current = await getEntry(admin(), PAGES, page.id)
        await saveEntry(admin(), PAGES, page.id, { data: { ...current.data, slug: 'eerste' }, baseVersionId: current.meta.latestVersionId })
        await publishEntry(admin(), PAGES, page.id, {})
        held.release()
        expect(await following).toEqual([])
      } finally {
        list.mockRestore()
      }
      await deliver()
      expect(heard.flatMap(told => told.moves).map(move => [move.from, move.to])).toEqual([['/een', '/eerste']])
      expect((await test.owner.select().from(tables.publicPaths)).map(row => row.path)).toEqual(['/eerste'])
      expect(await followPublicPaths(admin())).toEqual([])
    })

    it('tells each move once when two follow every address together', async () => {
      for (const slug of ['een', 'twee']) {
        const page = await createEntry(admin(), PAGES, { data: { title: slug, slug } })
        await publishEntry(admin(), PAGES, page.id, {})
      }
      await test.owner.delete(tables.publicPaths)
      heard.length = 0
      const runs = await Promise.all([followPublicPaths(admin()), followPublicPaths(admin())])
      expect(runs.flat().map(move => move.to).sort()).toEqual(['/een', '/twee'])
      await deliver()
      expect(heard.flatMap(told => told.moves)).toHaveLength(2)
      expect(await test.owner.$count(tables.publicPaths)).toBe(2)
    })
  })

  it('forgets a deleted entry\'s address also while a publish follows the addresses (concurrency pass)', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Weg', slug: 'weg' } })
    await publishEntry(admin(), PAGES, page.id, {})
    await deliver()
    expect(await hasPublicAddress(test, page.id)).toBe(true)
    // As if it was somewhere else before: the follow has the page's address to store (it stores only what changed).
    await test.owner.update(tables.publicPaths).set({ path: '/oud' })
    // A follow read the addresses (the page still among them) and is held before it stores them; the page is deleted.
    const held = hold()
    const following = followPublicPaths(contextBeforeQuery(admin(), 'insert', tables.publicPaths, held.wait))
    await held.reached
    const deleting = deleteEntry(admin(), PAGES, page.id)
    await waitingOrSettled(test.db, deleting)
    held.release()
    await Promise.all([following, deleting])
    await deliver()
    expect(await hasPublicAddress(test, page.id)).toBe(false)
  })

  it('tells the modules where published entries moved, and remembers where they are', async () => {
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
    expect(await isSitePath(test, '/wie-we-zijn')).toBe(true)
    expect(await isSitePath(test, '/over-ons')).toBe(false)

    expect(await hasPublicAddress(test, page.id)).toBe(true)
    expect(await hasPublicAddress(test, page.id.toUpperCase())).toBe(true)

    // Offline, it keeps its last path, so republishing it under another slug is a move too.
    await unpublishEntry(admin(), PAGES, page.id)
    await rename(page.id, 'team')
    expect(heard[2]!.moves).toMatchObject([{ from: '/wie-we-zijn', to: '/team' }])

    // Deleted, it is forgotten.
    await unpublishEntry(admin(), PAGES, page.id)
    await deleteEntry(admin(), PAGES, page.id)
    await deliver()
    expect(await test.owner.$count(tables.publicPaths)).toBe(0)
    expect(await hasPublicAddress(test, page.id)).toBe(false)
  })

  // Every publish follows every address: rewriting them all took about 1.5 s of a publish's 5 s with 10,000 addresses,
  // and left as many dead rows (performance review, 14 November 2026).
  it('stores only the addresses that changed, leaving the others\' rows as they are', async () => {
    const rowVersions = async () => new Map((await test.owner.execute<{ path: string, xmin: string }>(sql`select path, xmin::text from public_paths`)).map(row => [row.path, row.xmin]))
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

  // Read and publish speed RP3: after an item's publish only that item's addresses are read, when its source can say so.
  describe('following only what a publish moved', () => {
    const posts = probeAddresses[1]!
    const post = async (title: string, slug: string) => {
      const created = await createEntry(admin(), POSTS, { data: { title, slug } })
      await publishEntry(admin(), POSTS, created.id, {})
      await deliver()
      return created
    }
    /** Saves and publishes a post under `slug`, without following yet. */
    const republish = async (id: string, slug: string) => {
      const current = await getEntry(admin(), POSTS, id)
      await saveEntry(admin(), POSTS, id, { data: { ...current.data, slug }, baseVersionId: current.meta.latestVersionId })
      await publishEntry(admin(), POSTS, id, {})
    }
    /** Follows `id`'s publish as the subscriber does, counting the full reads of the posts' source. */
    const follow = async (id: string) => {
      const list = vi.spyOn(posts, 'list')
      try {
        const moves = await followPublicPaths(admin(), { collection: POSTS, id })
        return { moves, fullReads: list.mock.calls.length }
      } finally {
        list.mockRestore()
      }
    }
    /** A full read finds nothing more to move: the partial follow left `public_paths` as the full one would. */
    const settled = async () => expect(await followPublicPaths(admin())).toEqual([])

    it('reads only the published item when its source says what moved, and stores what a full read would', async () => {
      const one = await post('Een', 'een')
      const two = await post('Twee', 'twee')
      await republish(one.id, 'eerste')
      const { moves, fullReads } = await follow(one.id)
      expect(fullReads).toBe(0)
      expect(moves).toEqual([{ collection: POSTS, id: one.id, locale: 'nl', title: 'Een', from: '/posts/een', to: '/posts/eerste' }])
      expect(await isSitePath(test, '/posts/eerste')).toBe(true)
      expect(await isSitePath(test, '/posts/twee')).toBe(true)
      await settled()
      expect(two.id).toBeTruthy()
    })

    it('keeps an unpublished item\'s last path, so its republish under another slug is a move', async () => {
      const one = await post('Een', 'een')
      await unpublishEntry(admin(), POSTS, one.id)
      expect((await follow(one.id)).moves).toEqual([])
      expect(await isSitePath(test, '/posts/een')).toBe(true)
      await republish(one.id, 'later')
      expect((await follow(one.id)).moves).toMatchObject([{ id: one.id, from: '/posts/een', to: '/posts/later' }])
      await settled()
    })

    it('gives a deleted item\'s path to the next item without a full read', async () => {
      const one = await post('Een', 'een')
      await unpublishEntry(admin(), POSTS, one.id)
      await deleteEntry(admin(), POSTS, one.id)
      await purgeEntry(admin(), POSTS, one.id)
      await deliver()
      const two = await createEntry(admin(), POSTS, { data: { title: 'Twee', slug: 'een' } })
      await publishEntry(admin(), POSTS, two.id, {})
      const { moves, fullReads } = await follow(two.id)
      expect(fullReads).toBe(0)
      expect(moves).toMatchObject([{ id: two.id, from: null, to: '/posts/een' }])
      await settled()
    })

    it('reads everything when another entry holds a path the published item claims, and decides as a full read', async () => {
      // An offline post keeps /posts/een in public_paths; another post published there claims the same path.
      const one = await post('Een', 'een')
      await unpublishEntry(admin(), POSTS, one.id)
      const current = await getEntry(admin(), POSTS, one.id)
      await saveEntry(admin(), POSTS, one.id, { data: { ...current.data, slug: 'ander' }, baseVersionId: current.meta.latestVersionId })
      const two = await createEntry(admin(), POSTS, { data: { title: 'Twee', slug: 'een' } })
      await publishEntry(admin(), POSTS, two.id, {})
      const { moves, fullReads } = await follow(two.id)
      expect(fullReads).toBe(1)
      expect(moves).toMatchObject([{ id: two.id, from: null, to: '/posts/een' }])
      await settled()
    })

    it('reads a source whole when it has no partial read (the pages), and not the others for a page\'s publish', async () => {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
      await publishEntry(admin(), PAGES, page.id, {})
      const list = vi.spyOn(posts, 'list')
      try {
        expect(await followPublicPaths(admin(), { collection: PAGES, id: page.id })).toMatchObject([{ id: page.id, to: '/over-ons' }])
        expect(list).not.toHaveBeenCalled()
      } finally {
        list.mockRestore()
      }
      await settled()
    })
  })

  // The address index: each address's summary is kept by the follow, and `publicAddresses` reads it in one query.
  describe('the address index', () => {
    const languages = async () => languagesOf(await readSiteSettings(test))
    const listed = async () => publicAddresses(admin(), await languages())
    /** The index answers what the sources answer. */
    const asSources = async () => expect(await listed()).toEqual(await sourceAddresses(admin(), await languages()))

    it('keeps a title changed on the same path, without telling a move', async () => {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      heard.length = 0
      const current = await getEntry(admin(), PAGES, page.id)
      await saveEntry(admin(), PAGES, page.id, { data: { ...current.data, title: 'Wie we zijn' }, baseVersionId: current.meta.latestVersionId })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      expect((await listed()).map(address => [address.path, address.title])).toEqual([['/over-ons', 'Wie we zijn']])
      expect(heard).toEqual([])
      await asSources()
    })

    it('leaves an unpublished entry out at once, keeping its last path for a later move', async () => {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Weg', slug: 'weg' } })
      const stays = await createEntry(admin(), PAGES, { data: { title: 'Blijft', slug: 'blijft' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await publishEntry(admin(), PAGES, stays.id, {})
      await deliver()
      await unpublishEntry(admin(), PAGES, page.id)
      await deliver()
      expect((await listed()).map(address => address.path)).toEqual(['/blijft'])
      expect(await isSitePath(test, '/weg')).toBe(true)
      await asSources()
      // Published again where it was: listed again, still no move.
      heard.length = 0
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      expect((await listed()).map(address => address.path)).toEqual(['/blijft', '/weg'])
      expect(heard).toEqual([])
    })

    it('keeps noindex and the dates as the source gives them', async () => {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Verborgen', slug: 'verborgen' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      const pages = probeAddresses[0]!
      const original = pages.list.bind(pages)
      const list = vi.spyOn(pages, 'list').mockImplementation(async (ctx, languages) => (await original(ctx, languages)).map(address => ({ ...address, noindex: true })))
      try {
        await followPublicPaths(admin())
        const [address] = await listed()
        expect(address).toMatchObject({ noindex: true })
        expect(address!.updatedAt).toBe((await sourceAddresses(admin(), await languages()))[0]!.updatedAt)
        await asSources()
      } finally {
        list.mockRestore()
      }
      await followPublicPaths(admin())
      expect((await listed())[0]).toMatchObject({ noindex: false })
    })

    it('lists every public language, and leaves a language out once it is no longer public', async () => {
      await test.owner.insert(tables.settings).values({ id: 1, values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never })
        .onConflictDoUpdate({ target: tables.settings.id, set: { values: sql`excluded.values` } })
      const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      expect((await listed()).map(address => `${address.locale} ${address.path}`)).toEqual(['en /en/over-ons', 'nl /over-ons'])
      await asSources()
      expect((await publicAddresses(admin(), { default: 'nl', visible: [] })).map(address => address.path)).toEqual(['/over-ons'])
    })

    it('holds two modules\' sources, the earlier one keeping a path both claim, and counts a module\'s only while it is on', async () => {
      await loadEntryProbe(test, { plugins: [listener, other] })
      things.length = 0
      things.push(thing('t1', 'dingen/een'), thing('t2', 'gedeeld'))
      const page = await createEntry(admin(), PAGES, { data: { title: 'Gedeeld', slug: 'gedeeld' } })
      await publishEntry(admin(), PAGES, page.id, {})
      await deliver()
      expect((await listed()).map(address => `${address.path} ${address.collection}`)).toEqual(['/dingen/een other-things', '/gedeeld entry-probe-pages'])
      expect((await listed())[0]).toMatchObject({ id: 't1', title: 'Ding t1', noindex: true, publishedAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-02T10:00:00.000Z' })
      await asSources()
      // Switched off, its addresses leave the list at once; the next full follow takes them offline.
      setInstalledModuleSwitch(['entry-probe', 'listener', 'other'], ['entry-probe', 'listener'])
      expect((await listed()).map(address => address.path)).toEqual(['/gedeeld'])
      await followPublicPaths(admin())
      expect(await test.owner.$count(tables.publicPaths, sql`${tables.publicPaths.live}`)).toBe(1)
      await asSources()
    })

    it('follows a save of a collection without drafts, which is live at once', async () => {
      await loadEntryProbe(test, { plugins: [listener, noted] })
      const note = await createEntry(admin(), NOTES, { data: { title: 'Eerste notitie' } })
      await deliver()
      expect((await listed()).map(address => address.title)).toEqual(['Eerste notitie'])
      const current = await getEntry(admin(), NOTES, note.id)
      await saveEntry(admin(), NOTES, note.id, { data: { ...current.data, title: 'Andere notitie' }, baseVersionId: current.meta.latestVersionId })
      // The save's follow runs on the worker, after the commit.
      expect((await listed()).map(address => address.title)).toEqual(['Eerste notitie'])
      await deliver()
      expect((await listed()).map(address => address.title)).toEqual(['Andere notitie'])
      await asSources()
    })

    it('can lag behind a change no event follows until the next full follow, which the worker runs every quarter of an hour', async () => {
      await loadEntryProbe(test, { plugins: [listener, other] })
      things.length = 0
      things.push(thing('t1', 'dingen/een'))
      await followPublicPaths(admin())
      // A source's answer changes with no publish (a deploy, a setting): the index still says what it said.
      things[0] = { ...things[0]!, title: 'Ander ding' }
      expect((await listed())[0]!.title).toBe('Ding t1')
      await followPublicPaths(admin())
      expect((await listed())[0]!.title).toBe('Ander ding')
      await asSources()
      expect(coreSchedules({ db: test.db }).find(schedule => schedule.name === 'paths.follow')).toMatchObject({ intervalMs: FOLLOW_EVERY_MS })
      expect(FOLLOW_EVERY_MS).toBe(15 * 60 * 1000)
    })
  })

  it('says an entry has no public address for anything that is not an id, wildcards included', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(admin(), PAGES, page.id, {})
    for (const id of ['%', '_', '', `${page.id.slice(0, 8)}%`, 'not-an-id']) expect(await hasPublicAddress(test, id)).toBe(false)
  })

  it('counts a module\'s sources only while the module is on', async () => {
    expect(hasAddresses(PAGES)).toBe(true)
    expect(hasAddresses('forms')).toBe(false)
    setInstalledModuleSwitch(['entry-probe', 'listener'], ['listener'])
    expect(hasAddresses(PAGES)).toBe(false)
  })
})
