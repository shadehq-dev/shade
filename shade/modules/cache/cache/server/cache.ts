import { randomUUID } from 'node:crypto'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { forbidden, validation } from '../../../../kernel/errors.ts'
import { log } from '../../../../kernel/log.ts'
import { installedModuleOf, requireCapability } from '../../../../kernel/modules/capabilities/index.ts'
import type { Cache } from '../../../../kernel/ports.ts'
import { isTracing, span } from '../../../../kernel/trace.ts'

/*
 * The modules' cache (decision 0007 point 3): values a trusted module can rebuild, kept in Redis behind the kernel's
 * cache port, for every container alike, behind the `cache` capability.
 *
 * - The module is the one core made the context for (`installedModuleOf`), never `ctx.plugin`: its keys and its own tags are
 *   its own (`package:<module>:<key>`, `module-tag:<module>:<tag>`), so it can never read or clear another's.
 * - Every value has an expiry: an hour by default, a day at most. Values are JSON, at most `maxValueBytes`; at most
 *   `maxKeys` of them per module (a cache group: past it, the oldest written goes).
 * - Tags say what a value depends on. Core's content tags (`collection:<slug>`, `entry:<slug>:<id>`, `media`, `site`)
 *   are cleared when that content changes, on the bus (`events.ts` hears the content events and calls
 *   `clearContentTags`); a module clears its own tags (`clearTag`).
 * - A tag is a version: clearing it sets a new random version (one Redis write, seen by every container at once).
 *   A value keeps the versions of its tags as they were when it was read; it is a miss once one differs. A version
 *   lives as long as the longest-lived value (a day), so a tag that expired never makes an older value valid again.
 * - When Redis does not answer, a read is a miss (`wrap` runs its function), a write and a clear do nothing, and it is
 *   logged: the cache never breaks a module.
 * - A content clear a container could not make (Redis down) is owed: before its next call to the cache, and every 5
 *   seconds (`settleContentClears`, its follower), it moves the content epoch on, which every value keeps, so every
 *   module's cached values read as a miss once. Simpler than remembering which tags it missed, and as safe.
 */

/** A cached value: anything JSON can hold. */
export type CacheValue = string | number | boolean | null | CacheValue[] | { [key: string]: CacheValue }

/**
 * What a value depends on: core's content tags, cleared by core when that content changes, or a tag of the module's
 * own (any other text), cleared with `clearTag`.
 */
export type CacheTag = `collection:${string}` | `entry:${string}:${string}` | 'media' | 'site' | (string & {})

/** How long a value is kept and what it depends on. */
export interface CacheOptions {
  /** 1 second to a day; an hour when left out. */
  ttlMs?: number
  /** At most 20. */
  tags?: readonly CacheTag[]
}

/** One module's cache, as `moduleCache(ctx)` gives it (the SDK's `ModuleCache`). */
export interface ModuleCache {
  /** The value; null when it is not there, expired, one of its tags was cleared, or Redis does not answer. */
  get<T extends CacheValue = CacheValue>(key: string): Promise<T | null>
  /**
   * Keeps a value (JSON, at most `maxValueBytes`, VALIDATION otherwise). Its tags' versions are read now: for a value
   * read from content, use `wrap`, which reads them before the content, so a change meanwhile is never kept.
   */
  set(key: string, value: CacheValue, options?: CacheOptions): Promise<void>
  delete(key: string): Promise<void>
  /** Clears one of the module's own tags: every value tagged with it is a miss from now on, in every container. */
  clearTag(tag: string): Promise<void>
  /**
   * The cached value, or `read()`'s, kept for next time (null too). A value larger than `maxValueBytes` is given but
   * not kept. With Redis down, it is `read()` every time.
   */
  wrap<T extends CacheValue>(key: string, read: () => T | Promise<T>, options?: CacheOptions): Promise<T>
}

const CACHE_DEFAULT_TTL_MS = 60 * 60 * 1000
const CACHE_MAX_TTL_MS = 24 * 60 * 60 * 1000
const MIN_TTL_MS = 1000
export const CACHE_DEFAULT_MAX_KEYS = 1000
export const CACHE_MAX_MAX_KEYS = 10_000
export const CACHE_DEFAULT_MAX_VALUE_BYTES = 64 * 1024
export const CACHE_MAX_MAX_VALUE_BYTES = 1024 * 1024
const MAX_KEY_LENGTH = 200
const MAX_TAGS = 20

/** A module's cache quotas, from its declaration. */
interface CacheLimits {
  maxKeys: number
  maxValueBytes: number
}

const limitsOf = (params: Record<string, unknown> | null): CacheLimits => ({
  maxKeys: typeof params?.maxKeys === 'number' ? params.maxKeys : CACHE_DEFAULT_MAX_KEYS,
  maxValueBytes: typeof params?.maxValueBytes === 'number' ? params.maxValueBytes : CACHE_DEFAULT_MAX_VALUE_BYTES
})

// eslint-disable-next-line no-control-regex -- control characters are what it refuses
const CONTROL = /[\u0000-\u001F\u007F]/

/** A key or tag: a text of 1 to 200 characters without control characters (VALIDATION otherwise). */
function checkedText(text: unknown, what: 'key' | 'tag'): string {
  if (typeof text !== 'string' || !text || text.length > MAX_KEY_LENGTH || CONTROL.test(text)) {
    throw validation(`A cache ${what} is a text of 1 to ${MAX_KEY_LENGTH} characters, without control characters`)
  }
  return text
}

/** Whether a tag is one of core's content tags, which only core clears. */
const isContentTag = (tag: string) => tag === 'media' || tag === 'site' || tag.startsWith('collection:') || tag.startsWith('entry:')

function checkedTag(tag: unknown): string {
  const text = checkedText(tag, 'tag')
  if (isContentTag(text) && !/^(?:media|site|collection:[^:]+|entry:[^:]+:[^:]+)$/.test(text)) {
    throw validation({ key: 'cache.errors.contentTag' }, 'A content tag is media, site, collection: followed by a collection\'s slug, or entry: followed by its slug, a colon and the entry\'s id')
  }
  return text
}

function checkedTags(tags: unknown): string[] {
  if (tags === undefined) return []
  if (!Array.isArray(tags) || tags.length > MAX_TAGS) throw validation(`A value has at most ${MAX_TAGS} tags`)
  return [...new Set(tags.map(checkedTag))]
}

function checkedTtl(ttlMs: unknown): number {
  if (ttlMs === undefined) return CACHE_DEFAULT_TTL_MS
  if (typeof ttlMs !== 'number' || !Number.isInteger(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > CACHE_MAX_TTL_MS) {
    throw validation({ key: 'cache.errors.ttl' }, 'ttlMs is a whole number of milliseconds, from 1000 (a second) to a day')
  }
  return ttlMs
}

/** The value as JSON text; VALIDATION for what JSON can't hold. */
function jsonOf(value: unknown): string {
  let json: string | undefined
  try {
    json = JSON.stringify(value)
  } catch {
    json = undefined
  }
  if (json === undefined) throw validation({ key: 'cache.errors.json' }, 'A cached value is something JSON can hold')
  return json
}

const tooLarge = (json: string, limits: CacheLimits) => Buffer.byteLength(json) > limits.maxValueBytes

/**
 * What a value was read under: its tags' versions (null: never cleared) and the content epoch, which every content
 * clear a container could not make (Redis down) moves on once it can, so every value reads as a miss.
 */
interface ReadUnder {
  t: Record<string, string | null>
  e: string | null
}

/** What the port holds for one value: the value, and what it was read under. */
interface Stored extends ReadUnder {
  v: CacheValue
}

/** The content epoch's key. */
const EPOCH_KEY = 'content-epoch'

const tagKey = (plugin: string, tag: string) => (isContentTag(tag) ? `content-tag:${tag}` : `plugin-tag:${plugin}:${tag}`)

/** The current version of each tag, and the content epoch. */
async function readUnder(port: Cache, plugin: string, tags: readonly string[]): Promise<ReadUnder> {
  const [epoch, ...versions] = await Promise.all([port.get<string>(EPOCH_KEY), ...tags.map(tag => port.get<string>(tagKey(plugin, tag)))])
  return { t: Object.fromEntries(tags.map((tag, at) => [tag, versions[at] ?? null])), e: epoch ?? null }
}

/** Whether a stored value is still current: the same epoch and the same version of each of its tags. */
function current(stored: Stored, now: ReadUnder): boolean {
  return (stored.e ?? null) === now.e && Object.keys(stored.t ?? {}).every(tag => now.t[tag] === stored.t[tag])
}

/** Sets a new version of a tag: every value that kept the old one is a miss from now on. */
const bump = (port: Cache, key: string) => port.set(key, randomUUID(), CACHE_MAX_TTL_MS)

/** The last time a module's cache call was logged as failing, so a Redis that is down doesn't flood the log. */
let lastWarned = 0
const WARN_EVERY_MS = 10_000

function warn(plugin: string | null, message: string, error: unknown): void {
  const now = Date.now()
  if (plugin !== null && now - lastWarned < WARN_EVERY_MS) return
  if (plugin !== null) lastWarned = now
  log.warn(message, { ...(plugin === null ? {} : { plugin }), error })
}

/**
 * The cache of the module core made `ctx` for (`moduleOfContext`; FORBIDDEN for core's own contexts and contexts a
 * module made up). The first call checks the `cache` capability (FORBIDDEN without it, counted for the module), whose
 * parameters give the quotas; the check holds for this handle, so take one per request or run.
 */
export function moduleCache(ctx: ServiceContext): ModuleCache {
  const plugin = installedModuleOf(ctx, () => forbidden({ key: 'cache.errors.modulesOwn' }, 'The cache is a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  const port = ctx.cache
  let checked: Promise<CacheLimits> | undefined
  const check = () => (checked ??= requireCapability(ctx, 'cache').then(limitsOf))
  const entryKey = (key: string) => `package:${plugin}:${key}`
  const group = (limits: CacheLimits) => ({ name: `package:${plugin}`, limit: limits.maxKeys })

  /** Runs `work` on the port; what Redis fails with is logged and answered with `fallback`. No port: `fallback`. */
  async function safely<T>(fallback: T, work: (port: Cache) => Promise<T>): Promise<T> {
    if (!port) return fallback
    try {
      await settleContentClears(port)
      return await work(port)
    } catch (error) {
      warn(plugin, 'The plugin cache could not reach Redis: read as a miss', error)
      return fallback
    }
  }

  /** The stored value when it is there and none of its tags was cleared since. */
  const read = (key: string) => safely<{ value: CacheValue } | null>(null, async (port) => {
    const stored = await port.get<Stored>(entryKey(key))
    if (!stored) return null
    return current(stored, await readUnder(port, plugin, Object.keys(stored.t ?? {}))) ? { value: stored.v } : null
  })

  const cache: ModuleCache = {
    async get<T extends CacheValue = CacheValue>(key: string): Promise<T | null> {
      const name = checkedText(key, 'key')
      await check()
      return ((await read(name))?.value ?? null) as T | null
    },

    async set(key, value, options = {}) {
      const name = checkedText(key, 'key')
      const ttlMs = checkedTtl(options.ttlMs)
      const tags = checkedTags(options.tags)
      const limits = await check()
      const json = jsonOf(value)
      if (tooLarge(json, limits)) throw validation(`The value is larger than ${limits.maxValueBytes} bytes`)
      await safely(undefined, async port => port.set(entryKey(name), { v: JSON.parse(json) as CacheValue, ...await readUnder(port, plugin, tags) }, ttlMs, { group: group(limits) }))
    },

    async delete(key) {
      const name = checkedText(key, 'key')
      const limits = await check()
      await safely(undefined, port => port.delete(entryKey(name), { group: group(limits).name }))
    },

    async clearTag(tag) {
      const name = checkedTag(tag)
      if (isContentTag(name)) throw validation({ key: 'cache.errors.contentTagsCore' }, 'Content tags are cleared by SHADE when that content changes')
      await check()
      await safely(undefined, port => bump(port, tagKey(plugin, name)))
    },

    async wrap<T extends CacheValue>(key: string, compute: () => T | Promise<T>, options: CacheOptions = {}): Promise<T> {
      const name = checkedText(key, 'key')
      const ttlMs = checkedTtl(options.ttlMs)
      const tags = checkedTags(options.tags)
      const limits = await check()
      const hit = await read(name)
      if (hit) return hit.value as T
      // The tags' versions before the read: a change while it runs makes what it gives a miss next time.
      const under = await safely<ReadUnder | null>(null, port => readUnder(port, plugin, tags))
      const json = jsonOf(await compute())
      const value = JSON.parse(json) as T
      if (!under) return value
      if (tooLarge(json, limits)) {
        log.warn(`A value larger than ${limits.maxValueBytes} bytes was not cached`, { plugin })
        return value
      }
      await safely(undefined, port => port.set(entryKey(name), { v: value, ...under }, ttlMs, { group: group(limits) }))
      return value
    }
  }
  return isTracing() ? traced(cache, plugin) : cache
}

/** The module's cache with each call a span (decision 0018 point 11.3): `ctx.cache <call>` with `plugin`, never the key or the value. */
function traced(cache: ModuleCache, plugin: string): ModuleCache {
  const call = <T>(name: string, work: () => Promise<T>) => span(`ctx.cache ${name}`, { plugin }, work)
  return {
    get: <T extends CacheValue = CacheValue>(key: string) => call('get', () => cache.get<T>(key)),
    set: (key, value, options) => call('set', () => cache.set(key, value, options)),
    delete: key => call('delete', () => cache.delete(key)),
    clearTag: tag => call('clearTag', () => cache.clearTag(tag)),
    wrap: (key, read, options) => call('wrap', () => cache.wrap(key, read, options))
  }
}

// ── For core: the content events ─────────────────────────────────────────────────────────────────────────────

/** The content tags core clears. */
export type ContentTag = `collection:${string}` | `entry:${string}:${string}` | 'media' | 'site'

/** The tags of an entry that changed: its own and its collection's. */
export const entryTags = (collection: string, id: string): ContentTag[] => [`collection:${collection}`, `entry:${collection}:${id}`]

/**
 * Clears content tags for every module, after the change committed (the cache's immediate subscriptions in
 * `events.ts`, for entries, media and the site settings): one Redis write per tag, seen by every container. Never
 * throws into the change: a failure is logged and owed (`settleContentClears`).
 */
export async function clearContentTags(ctx: Pick<ServiceContext, 'cache'>, tags: readonly ContentTag[]): Promise<void> {
  const port = ctx.cache
  if (!port) return
  try {
    await settleContentClears(port)
    await Promise.all(tags.map(tag => bump(port, tagKey('', tag))))
  } catch (error) {
    owing.add(port)
    warn(null, `The plugin cache's content tags could not be cleared (${tags.join(', ')}): every cached value is cleared once Redis answers again`, error)
  }
}

/**
 * Clears every module's cached values at once, for every container: moves the content epoch on, so each reads as a miss.
 * For what replaces the content underneath them all, a restore or a content import, run from the console once the data is
 * back. Throws when Redis does not answer, so the command can say the values were not cleared.
 */
export async function clearEveryModuleCache(port: Cache): Promise<void> {
  await bump(port, EPOCH_KEY)
}

/** The cache ports (one per container) that owe a content clear they could not make. */
const owing = new WeakSet<Cache>()

/**
 * Makes good a content clear this container could not make (Redis down): moves the content epoch on, so every
 * module's cached value reads as a miss, since which tags it missed may be more than one change. Runs before the
 * container's next call to the cache and every few seconds (`apps/api/src/bootstrap/follow.ts`); throws while Redis
 * still does not answer, and the container keeps owing it.
 */
export async function settleContentClears(port: Cache | undefined): Promise<void> {
  if (!port || !owing.has(port)) return
  await bump(port, EPOCH_KEY)
  owing.delete(port)
}
