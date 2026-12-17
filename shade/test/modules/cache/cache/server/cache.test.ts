// Every feature's manifest part, and with them the cache capability (decisions 0007 point 3, 0011).
import '../../../../../exports/manifest-parts.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { asModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { manualClock, memoryCoordination, type ManualClock, type MemoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { configureLog, log } from '../../../../../kernel/log.ts'
import { defineModule } from '../../../../../kernel/modules/index.ts'
import type { Cache } from '../../../../../kernel/ports.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { clearContentTags, clearEveryModuleCache, moduleCache, settleContentClears } from '../../../../../modules/cache/cache/server/cache.ts'
// The cache's subscriptions on the bus, which clear the content tags when content changes (entries, media, settings).
import '../../../../../modules/cache/cache/server/events.ts'
import { createEntry, deleteEntry, publishEntry, restoreEntryVersion, saveEntry, unpublishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { restoreEntry } from '../../../../../modules/content/entries/server/trash.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { updateMedia, uploadMedia } from '../../../../../modules/media/media/server/media.ts'
import { deleteMedia, restoreMedia } from '../../../../../modules/media/media/server/trash.ts'
import { updateSettings } from '../../../../../modules/settings/settings/server/settings.ts'
import { loadEntryProbe, NOTES, PAGES, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

/*
 * The modules' cache (decision 0007 point 3, KA5): `moduleCache(ctx)` in Redis behind the cache port, for trusted
 * modules with the `cache` capability. Two containers share Redis: here two contexts share one set of memory ports.
 */

const HOUR = 60 * 60 * 1000
const photo = async () => new Uint8Array(await sharp({ create: { width: 20, height: 20, channels: 3, background: '#3a7' } }).jpeg().toBuffer())
const cacheModule = (name: string, cache: Record<string, unknown> | null = {}) =>
  defineModule({ name, version: '1.0.0', description: 'Caches', capabilities: (cache ? { cache } : {}) as never })

describe('moduleCache (decision 0007 point 3)', () => {
  let test: TestDatabase
  let root: string
  let clock: ManualClock
  let ports: MemoryCoordination
  let lines: string[]
  let undoLog: () => void

  beforeEach(async () => {
    test = await createTestDatabase()
    root = await mkdtemp(path.join(tmpdir(), 'shade-cache-'))
    clock = manualClock(Date.now())
    ports = memoryCoordination(clock)
    lines = []
    undoLog = configureLog({ write: line => void lines.push(line) })
  })
  afterEach(async () => {
    undoLog()
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })
  afterAll(() => {
    resetEntryProbe()
  })

  /** An admin's context in one container; `cache` is that container's cache port (both share the memory ports). */
  const admin = (cache: Cache | undefined = ports.cache): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    ...(cache ? { cache } : {})
  })
  /** The module's cache, as core makes its context for its routes (another container than the admin's, same Redis). */
  const own = (plugin = 'cache-a', cache?: Cache) => moduleCache(asModule(admin(cache), plugin))
  const load = (...plugins: ReturnType<typeof defineModule>[]) => loadEntryProbe(test, { plugins: plugins.length ? plugins : [cacheModule('cache-a')] })
  const warnings = () => lines.filter(line => line.includes('"warn"') || line.includes('WARN'))

  it('keeps each plugin\'s values and tags to itself', async () => {
    await load(cacheModule('cache-a'), cacheModule('cache-b'))
    await own('cache-a').set('price', 10, { tags: ['prices'] })
    expect(await own('cache-b').get('price')).toBeNull()
    await own('cache-b').set('price', 20, { tags: ['prices'] })
    expect(await own('cache-a').get('price')).toBe(10)
    await own('cache-b').clearTag('prices')
    expect(await own('cache-a').get('price')).toBe(10)
    expect(await own('cache-b').get('price')).toBeNull()
    await own('cache-a').delete('price')
    expect(await own('cache-a').get('price')).toBeNull()
  })

  it('refuses a plugin without the cache capability, core\'s own contexts and a context a plugin made up', async () => {
    await load(cacheModule('cache-a'), cacheModule('no-cache', null))
    await expect(own('no-cache').get('x')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(() => moduleCache(admin())).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }) as never)
    // The SDK's caller can't name another module: the context decides.
    const forged = { ...asModule(admin(), 'cache-a'), plugin: 'cache-b' }
    expect(() => moduleCache(forged)).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }) as never)
  })

  it('gives every value an expiry: an hour by default, at most a day', async () => {
    await load()
    const cache = own()
    await cache.set('default', 1)
    await cache.set('short', 2, { ttlMs: 2000 })
    await clock.advance(3000)
    expect(await cache.get('short')).toBeNull()
    await clock.advance(HOUR - 10_000)
    expect(await cache.get('default')).toBe(1)
    await clock.advance(10_000)
    expect(await cache.get('default')).toBeNull()
    await expect(cache.set('long', 1, { ttlMs: 25 * HOUR })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(cache.set('tiny', 1, { ttlMs: 10 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(cache.set('', 1)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(cache.set('x', undefined as never)).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('keeps to the plugin\'s quotas: values of at most maxValueBytes, at most maxKeys values (the oldest written goes)', async () => {
    await load(cacheModule('cache-a', { maxKeys: 2, maxValueBytes: 1024 }))
    const cache = own()
    await expect(cache.set('big', 'x'.repeat(2000))).rejects.toMatchObject({ code: 'VALIDATION' })
    let runs = 0
    const big = () => {
      runs++
      return 'x'.repeat(2000)
    }
    // wrap gives the value all the same, and keeps nothing.
    expect(await cache.wrap('big', big)).toHaveLength(2000)
    expect(await cache.wrap('big', big)).toHaveLength(2000)
    expect(runs).toBe(2)
    await cache.set('a', 1)
    await cache.set('b', 2)
    await cache.set('c', 3)
    expect(await cache.get('a')).toBeNull()
    expect(await cache.get('b')).toBe(2)
    expect(await cache.get('c')).toBe(3)
  })

  it('wraps a read: runs it once, keeps null too, and never keeps what a clear during the read made stale', async () => {
    await load()
    const cache = own()
    let runs = 0
    const read = async () => {
      runs++
      return { title: 'Over ons', at: runs }
    }
    expect(await cache.wrap('page', read)).toEqual({ title: 'Over ons', at: 1 })
    expect(await cache.wrap('page', read)).toEqual({ title: 'Over ons', at: 1 })
    expect(runs).toBe(1)
    expect(await cache.wrap('nothing', async () => null)).toBeNull()
    expect(await cache.wrap('nothing', async () => 'filled')).toBeNull()
    // The read started before the clear: what it gives may be stale, so it is not served afterwards.
    const during = await cache.wrap('during', async () => {
      await cache.clearTag('menu')
      return 'old'
    }, { tags: ['menu'] })
    expect(during).toBe('old')
    expect(await cache.get('during')).toBeNull()
  })

  it('refuses content tags it may not clear and tags that are not one', async () => {
    await load()
    const cache = own()
    for (const tag of ['media', 'site', `collection:${PAGES}`, `entry:${PAGES}:1`]) await expect(cache.clearTag(tag)).rejects.toMatchObject({ code: 'VALIDATION' })
    for (const tag of ['', 'collection:', 'entry:pages', 'x'.repeat(201), 'a\nb']) await expect(cache.set('k', 1, { tags: [tag] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(cache.set('k', 1, { tags: Array.from({ length: 21 }, (_, i) => `tag-${i}`) })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('clears an entry\'s and its collection\'s tags when it is saved, published, unpublished, trashed, restored or a version comes back, from another container', async () => {
    await load()
    const editor = admin(ports.cache)
    const page = await createEntry(editor, PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: { version: 2, nodes: [] } } })
    const cache = own()
    const keep = async () => {
      await cache.set('page', 'p', { tags: [`entry:${PAGES}:${page.id}`] })
      await cache.set('pages', 'list', { tags: [`collection:${PAGES}`] })
      await cache.set('notes', 'n', { tags: [`collection:${NOTES}`] })
    }
    const expectCleared = async (what: string) => {
      expect({ what, page: await cache.get('page'), pages: await cache.get('pages'), notes: await cache.get('notes') }).toEqual({ what, page: null, pages: null, notes: 'n' })
    }
    await keep()
    const saved = await saveEntry(editor, PAGES, page.id, { data: { ...page.data, title: 'Over ons!' }, baseVersionId: page.meta.latestVersionId })
    await expectCleared('saved')
    await keep()
    await publishEntry(editor, PAGES, page.id, {})
    await expectCleared('published')
    await keep()
    await unpublishEntry(editor, PAGES, page.id)
    await expectCleared('unpublished')
    await keep()
    await restoreEntryVersion(editor, PAGES, page.id, page.meta.latestVersionId!, { baseVersionId: saved.meta.latestVersionId })
    await expectCleared('version restored')
    await keep()
    await deleteEntry(editor, PAGES, page.id)
    await expectCleared('trashed')
    await keep()
    await restoreEntry(editor, PAGES, page.id)
    await expectCleared('restored')
  })

  it('clears `media` when a media item changes and `site` when the site settings do', async () => {
    await load()
    const editor = admin(ports.cache)
    const cache = own()
    const keep = async () => {
      await cache.set('media', 'm', { tags: ['media'] })
      await cache.set('site', 's', { tags: ['site'] })
    }
    await keep()
    const image = await uploadMedia(editor, { filename: 'kantoor.jpg', data: await photo() })
    expect(await cache.get('media')).toBeNull()
    expect(await cache.get('site')).toBe('s')
    for (const [what, change] of [
      ['updated', () => updateMedia(editor, image.id, { alt: 'Het kantoor' })],
      ['trashed', () => deleteMedia(editor, image.id)],
      ['restored', () => restoreMedia(editor, image.id)]
    ] as const) {
      await keep()
      await change()
      expect({ what, media: await cache.get('media') }).toEqual({ what, media: null })
    }
    await keep()
    await updateSettings(editor, { siteName: 'Voorbeeld' })
    expect(await cache.get('site')).toBeNull()
    expect(await cache.get('media')).toBe('m')
  })

  it('reads as a miss when Redis does not answer, and never breaks the plugin or a save; it logs', async () => {
    await load()
    const down: Cache = {
      get: async () => Promise.reject(new Error('connect ECONNREFUSED')),
      set: async () => Promise.reject(new Error('connect ECONNREFUSED')),
      delete: async () => Promise.reject(new Error('connect ECONNREFUSED')),
      take: async () => Promise.reject(new Error('connect ECONNREFUSED'))
    }
    const cache = own('cache-a', down)
    expect(await cache.get('page')).toBeNull()
    await cache.set('page', 1, { tags: ['menu'] })
    await cache.delete('page')
    await cache.clearTag('menu')
    let runs = 0
    const read = async () => ++runs
    expect(await cache.wrap('page', read)).toBe(1)
    expect(await cache.wrap('page', read)).toBe(2)
    expect(warnings().join('\n')).toContain('cache')
    lines.length = 0
    // An editor's save in a container whose Redis is down still saves; the failed clear is logged.
    const page = await createEntry(admin(down), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: { version: 2, nodes: [] } } })
    expect(page.data.title).toBe('Over ons')
    expect(warnings().join('\n')).toContain('cache')
  })

  it('never serves what a content clear lost while Redis was down would have cleared: after recovery every value misses once', async () => {
    await load()
    // This container's connection to Redis, which goes down and comes back; the module reads from another container.
    let down = false
    const flaky: Cache = {
      get: async key => (down ? Promise.reject(new Error('connect ECONNREFUSED')) : ports.cache.get(key)),
      set: async (key, value, ttlMs, options) => (down ? Promise.reject(new Error('connect ECONNREFUSED')) : ports.cache.set(key, value, ttlMs, options)),
      delete: async (key, options) => (down ? Promise.reject(new Error('connect ECONNREFUSED')) : ports.cache.delete(key, options)),
      take: async key => (down ? Promise.reject(new Error('connect ECONNREFUSED')) : ports.cache.take(key))
    }
    const page = await createEntry(admin(flaky), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: { version: 2, nodes: [] } } })
    const cache = own()
    await cache.set('page', 'old', { tags: [`entry:${PAGES}:${page.id}`] })
    await cache.set('untagged', 'kept')
    down = true
    await saveEntry(admin(flaky), PAGES, page.id, { data: { ...page.data, title: 'Over ons!' }, baseVersionId: page.meta.latestVersionId })
    down = false
    // The clear this container owes is made good on its next call to Redis (or its 5-second retry), before anything else.
    await own('cache-a', flaky).get('anything')
    expect(await cache.get('page')).toBeNull()
    expect(await cache.get('untagged')).toBeNull()
    await cache.set('page', 'new', { tags: [`entry:${PAGES}:${page.id}`] })
    expect(await cache.get('page')).toBe('new')
  })

  it('makes good a lost content clear with the retry alone, when nothing else calls Redis', async () => {
    await load()
    let down = false
    const flaky: Cache = { ...ports.cache, set: async (key, value, ttlMs, options) => (down ? Promise.reject(new Error('connect ECONNREFUSED')) : ports.cache.set(key, value, ttlMs, options)) }
    const cache = own()
    await cache.set('site', 'old', { tags: ['site'] })
    down = true
    await clearContentTags({ cache: flaky }, ['site'])
    expect(await cache.get('site')).toBe('old')
    down = false
    await settleContentClears(flaky)
    expect(await cache.get('site')).toBeNull()
  })

  it('clears every plugin\'s values at once after a restore or an import, whatever their tags; later values are kept', async () => {
    await load(cacheModule('cache-a'), cacheModule('cache-b'))
    await own('cache-a').set('menu', 'old', { tags: ['collection:pages'] })
    await own('cache-b').set('untagged', 'old')
    // The restore's console, a process of its own with the same Redis.
    await clearEveryModuleCache(ports.cache)
    expect(await own('cache-a').get('menu')).toBeNull()
    expect(await own('cache-b', ports.cache).get('untagged')).toBeNull()
    await own('cache-a').set('menu', 'new', { tags: ['collection:pages'] })
    expect(await own('cache-a').get('menu')).toBe('new')
    // Redis not answering: it throws, so the command can say the values were not cleared.
    const down: Cache = {
      ...ports.cache,
      set: async () => {
        throw new Error('Redis down')
      }
    }
    await expect(clearEveryModuleCache(down)).rejects.toThrow('Redis down')
  })
})
