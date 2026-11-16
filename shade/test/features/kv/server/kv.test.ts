// Every feature's manifest part, and with them kv's capability and privacy entry (decisions 0008, 0018).
import '../../../../exports/manifest-parts.ts'
import { readFileSync } from 'node:fs'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { forPlugin, asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { definePlugin, loadPlugins, setUntrustedPlugins } from '../../../../kernel/plugins/index.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { setOptionalCapability } from '../../../../features/plugin-manager/server/capabilities.ts'
import { installSandboxPackage, listUntrustedPluginRows, removeUntrustedPlugin, sandboxCall, untrustedPluginOf, updateUntrustedPluginSettings } from '../../../../features/plugin-manager/server/untrusted.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { purgeExpired, updateRetention } from '../../../../features/retention/server/retention.ts'
import { deleteUser } from '../../../../features/users/server/users.ts'
import { uninstallPlugin } from '../../../../features/plugin-manager/server/turn-off.ts'
import { pluginKv } from '../../../../features/kv/server/kv.ts'
import { purgeKvKeys } from '../../../../features/kv/server/purge.ts'
import { writeAdminKvValue } from '../../../../features/kv/server/admin-values.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { recordSpans } from '../../../testing/trace.ts'
import { holdLock } from '../../../testing/locks.ts'

/*
 * kv for every plugin (decision 0010 point 18; decision 0003 point 4; plugin platform design §4.9, §8): one service for
 * trusted plugins (`pluginKv`) and untrusted ones (the bridge's `kv.*`), with the same checks and quotas.
 */

const noSandbox = { route: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), hook: async () => {}, event: async () => {}, health: async () => ({ ok: true }) }
const keepsNothing = { purpose: 'labels.cards', personal: 'none' } as const

describe.skipIf(!TEST_DATABASE_URL)('pluginKv (decision 0010)', () => {
  let test: TestDatabase
  const vault = createVault('kv-test-secret-0123456789abcdef-0123456789')
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setUntrustedPlugins([])
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    setUntrustedPlugins([])
    for (const table of [tables.pluginKvData, tables.untrustedPlugins, tables.plugins, tables.pluginCapabilities, tables.pluginRefusals, tables.users, tables.auditLog]) await test.db.delete(table)
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
  })

  const as = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault
  })
  const bridge = () => ({ db: test.db, vault, hooks: noopHooks }) as never

  /** Trusted plugins (development folders) with these kv declarations. */
  async function load(...plugins: ReturnType<typeof definePlugin>[]) {
    await loadPlugins(plugins, { db: test.db, migrate: false, pluginsDir: '.' })
  }
  const counter = (kv: Record<string, unknown> = { data: keepsNothing }) =>
    definePlugin({ name: 'counter', version: '1.0.0', description: 'Counts', capabilities: { kv } as never })
  /** The trusted plugin's own context, as core makes it for its routes and schedules. */
  const own = (plugin = 'counter') => pluginKv(asPlugin(as(), plugin))

  /** An untrusted plugin with kv, installed, switched on (the bridge answers only a plugin that is on) and in the sandbox's list. */
  async function untrusted(name: string, capabilities: Record<string, unknown> = { kv: { data: keepsNothing } }) {
    await installSandboxPackage(as(), {
      file: { format: 1, name, version: '1.0.0', description: 'Keeps things', capabilities, routes: [], code: 'export default { fetch() { return new Response("{}") } }' },
      confirm: name
    })
    await test.db.insert(tables.plugins).values({ name, enabled: true, settings: {} }).onConflictDoUpdate({ target: tables.plugins.name, set: { enabled: true } })
    setUntrustedPlugins((await listUntrustedPluginRows(test.db)).map(row => untrustedPluginOf(row, noSandbox)))
  }

  it('makes each call of a trusted plugin kv a span with the plugin, never the key or the value (decision 0019 point 11.3)', async () => {
    await load(counter())
    const recording = recordSpans()
    try {
      const kv = own()
      await kv.set('customer:eva@example.org', { note: 'eva@example.org' })
      expect(await kv.get('customer:eva@example.org')).toEqual({ note: 'eva@example.org' })
      await kv.increment('visits')
      await kv.list({ prefix: 'customer:' })
      await kv.delete('customer:eva@example.org')
      const calls = recording.spans.filter(item => item.name.startsWith('ctx.kv'))
      expect(calls.map(item => [item.name, item.attributes])).toEqual(['set', 'get', 'increment', 'list', 'delete'].map(call => [`ctx.kv ${call}`, { plugin: 'counter' }]))
      expect(JSON.stringify(recording.spans)).not.toMatch(/eva@example|customer|visits/)
    } finally {
      recording.restore()
    }
  })

  it('gives a trusted plugin its own get, set, delete, list and increment, and expires a key set with ttlMs', async () => {
    await load(counter())
    const kv = own()
    expect(await kv.get('missing')).toBeNull()
    await kv.set('greeting', { text: 'Hallo', at: new Date('2026-10-22T10:00:00Z') as never })
    // Stored as JSON keeps it: a date becomes its text.
    expect(await kv.get('greeting')).toEqual({ text: 'Hallo', at: '2026-10-22T10:00:00.000Z' })
    await kv.set('greeting', 'Dag')
    expect(await kv.get('greeting')).toBe('Dag')
    expect(await kv.increment('visits')).toBe(1)
    expect(await kv.increment('visits', 41)).toBe(42)
    expect(await kv.increment('visits', -2)).toBe(40)
    expect(await kv.get('visits')).toBe(40)
    await expect(kv.increment('greeting')).rejects.toMatchObject({ code: 'CONFLICT', message: '"greeting" holds a value, not a counter' })
    await expect(kv.increment('visits', 1.5)).rejects.toMatchObject({ code: 'VALIDATION' })

    for (const key of ['card:a', 'card:b', 'card:c', 'card_x', 'other']) await kv.set(key, key)
    // By prefix, in order, a page at a time; `_` and `%` are plain characters.
    const first = await kv.list({ prefix: 'card:', limit: 2 })
    expect(first.keys.map(item => item.key)).toEqual(['card:a', 'card:b'])
    expect(first.cursor).toBe('card:b')
    expect(await kv.list({ prefix: 'card:', limit: 2, cursor: first.cursor! })).toMatchObject({ keys: [{ key: 'card:c' }], cursor: null })
    expect((await kv.list({ prefix: 'card_' })).keys.map(item => item.key)).toEqual(['card_x'])
    await kv.delete('other')
    expect(await kv.get('other')).toBeNull()

    // A key with a time to live reads as missing once it has passed, and the purge deletes it.
    await kv.set('session', 'abc', { ttlMs: 1000 })
    expect(await kv.get('session')).toBe('abc')
    await test.db.update(tables.pluginKvData).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.pluginKvData.key, 'session'))
    expect(await kv.get('session')).toBeNull()
    expect((await kv.list({ prefix: 'sess' })).keys).toEqual([])
    // Counting on an expired key starts again.
    await kv.set('burst', 'x', { ttlMs: 60_000 })
    await test.db.update(tables.pluginKvData).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.pluginKvData.key, 'burst'))
    expect(await kv.increment('burst', 5)).toBe(5)
    expect(await purgeKvKeys(as())).toEqual({ expired: 1 })
    expect((await test.db.select().from(tables.pluginKvData).where(eq(tables.pluginKvData.key, 'session')))).toEqual([])

    await expect(kv.set('session', 'abc', { ttlMs: 10 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(kv.set('', 'x')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(kv.set('x'.repeat(201), 'x')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(kv.set('a\u001Fb', 'x')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(kv.set('nothing', undefined as never)).rejects.toMatchObject({ code: 'VALIDATION', message: 'A value is required (use kv.delete to remove a key)' })
  })

  it('counts atomically under concurrent increments', async () => {
    await load(counter())
    const kv = own()
    // A new counter and one that exists, each hit 50 times at once, by several connections.
    await kv.increment('old')
    await Promise.all(Array.from({ length: 50 }, () => Promise.all([kv.increment('new'), kv.increment('old', 2)])))
    expect(await kv.get('new')).toBe(50)
    expect(await kv.get('old')).toBe(101)
    // The sandbox's counter is the same service: as many at once from the bridge all count, too.
    await untrusted('tally')
    const counts = await Promise.all(Array.from({ length: 30 }, () => sandboxCall(bridge(), 'tally', 'kv.increment', { key: 'hits' })))
    expect([...counts as number[]].sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1))
    expect(await sandboxCall(bridge(), 'tally', 'kv.get', { key: 'hits' })).toBe(30)
  })

  it('sets a value only if it is still the one read, so two read-change-writes at once never lose one (the concurrency pass)', async () => {
    await load(counter())
    const kv = own()
    await kv.set('tags', ['a'])
    // Ten changes at once, each reading the list and writing it back with one more tag; a refused one reads again.
    const add = async (tag: string) => {
      for (;;) {
        const before = await kv.get<string[]>('tags')
        try {
          return await kv.set('tags', [...before!, tag], { ifUnchanged: before })
        } catch (error) {
          if ((error as { code?: string }).code !== 'CONFLICT') throw error
        }
      }
    }
    await Promise.all(Array.from({ length: 10 }, (_, i) => add(`t${i}`)))
    expect((await kv.get<string[]>('tags'))!.toSorted()).toEqual(['a', ...Array.from({ length: 10 }, (_, i) => `t${i}`)].toSorted())

    // null: only while the key is not there (or expired); a counter compares as its count.
    await kv.set('first', 1, { ifUnchanged: null })
    await expect(kv.set('first', 2, { ifUnchanged: null })).rejects.toMatchObject({ code: 'CONFLICT', key: 'kv.errors.changed' })
    await expect(kv.set('missing', 2, { ifUnchanged: 1 })).rejects.toMatchObject({ code: 'CONFLICT', key: 'kv.errors.changed' })
    await kv.increment('hits', 3)
    await kv.set('hits', 'reset', { ifUnchanged: 3 })
    expect(await kv.get('hits')).toBe('reset')
    // The sandbox's kv.set takes it too.
    await untrusted('lists')
    await sandboxCall(bridge(), 'lists', 'kv.set', { key: 'x', value: [1], ifUnchanged: null })
    await expect(sandboxCall(bridge(), 'lists', 'kv.set', { key: 'x', value: [2], ifUnchanged: [3] })).rejects.toMatchObject({ code: 'CONFLICT' })
    await sandboxCall(bridge(), 'lists', 'kv.set', { key: 'x', value: [1, 2], ifUnchanged: [1] })
    expect(await sandboxCall(bridge(), 'lists', 'kv.get', { key: 'x' })).toEqual([1, 2])
  })

  it('keeps to its quota', async () => {
    await load(counter({ data: keepsNothing, maxKeys: 5, maxValueBytes: 1024 }))
    const kv = own()
    await expect(kv.set('big', 'x'.repeat(1100))).rejects.toMatchObject({ code: 'VALIDATION', message: 'The value is larger than 1 KB' })
    // Ten new keys at once for five places: exactly five are kept, in the write's transaction.
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => (i % 2 ? kv.set(`k${i}`, i) : kv.increment(`k${i}`))))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(5)
    expect(results.filter(result => result.status === 'rejected').map(result => (result as PromiseRejectedResult).reason)).toEqual(Array.from({ length: 5 }, () => expect.objectContaining({ code: 'CONFLICT', message: 'The plugin\'s kv is full (5 keys)' })))
    expect(await test.db.$count(tables.pluginKvData, eq(tables.pluginKvData.plugin, 'counter'))).toBe(5)
    // Keys it has still change, and a deleted or expired key gives its place back.
    const kept = (await kv.list()).keys.map(item => item.key)
    await kv.set(kept[0]!, 'changed')
    await kv.delete(kept[1]!)
    await kv.set('new-one', 1)
    await expect(kv.set('one-more', 1)).rejects.toMatchObject({ code: 'CONFLICT' })
    await test.db.update(tables.pluginKvData).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.pluginKvData.key, 'new-one'))
    await kv.set('one-more', 1)
    // A user's keys count toward the plugin's quota.
    const [ann] = await test.db.insert(tables.users).values({ email: 'ann@example.org', name: 'Ann' }).returning()
    await expect(kv.forUser(ann!.id).set('cart', [])).rejects.toMatchObject({ code: 'CONFLICT' })

    // An untrusted plugin is held to its own declaration the same way, by default 256 KB a value.
    await untrusted('cards', { kv: { data: keepsNothing, maxKeys: 2 } })
    await sandboxCall(bridge(), 'cards', 'kv.set', { key: 'a', value: 1 })
    await sandboxCall(bridge(), 'cards', 'kv.increment', { key: 'b' })
    await expect(sandboxCall(bridge(), 'cards', 'kv.set', { key: 'c', value: 1 })).rejects.toMatchObject({ code: 'CONFLICT', message: 'The plugin\'s kv is full (2 keys)' })
    await expect(sandboxCall(bridge(), 'cards', 'kv.set', { key: 'a', value: 'x'.repeat(256 * 1024) })).rejects.toMatchObject({ code: 'VALIDATION', message: 'The value is larger than 256 KB' })
  })

  it('checks the kv capability on every call, for both kinds of plugin', async () => {
    const without = definePlugin({ name: 'plain', version: '1.0.0', description: 'No kv', capabilities: {} })
    const maybe = definePlugin({ name: 'maybe', version: '1.0.0', description: 'kv if allowed', capabilities: { kv: { need: 'optional', data: keepsNothing } } })
    await load(without, maybe)
    await expect(own('plain').get('x')).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The plain plugin does not have the kv capability (not declared)' })
    // Optional and left off: refused until an admin switches it on, and again once switched off.
    const kv = own('maybe')
    await expect(kv.set('x', 1)).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The maybe plugin does not have the kv capability (skipped: switched off by an admin)' })
    await setOptionalCapability(as(), 'maybe', 'kv', { on: true })
    await kv.set('x', 1)
    expect(await kv.get('x')).toBe(1)
    await setOptionalCapability(as(), 'maybe', 'kv', { on: false })
    await expect(kv.get('x')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Core's own context is no plugin's: kv is a plugin's own.
    expect(() => pluginKv(as())).toThrow(/kv is a plugin's own/)

    // An untrusted plugin without kv in its declaration (a new sandbox package may leave it out): refused, counted.
    await untrusted('quiet', { http: {} })
    for (const method of ['kv.get', 'kv.set', 'kv.list', 'kv.delete', 'kv.increment']) {
      await expect(sandboxCall(bridge(), 'quiet', method, { key: 'x', value: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The quiet plugin does not have the kv capability (not declared)' })
    }
    const [counted] = await test.db.select().from(tables.pluginRefusals).where(eq(tables.pluginRefusals.plugin, 'quiet'))
    expect(counted).toMatchObject({ count: 5, lastAction: 'capability.kv' })
  })

  it('keeps one plugin from another\'s keys', async () => {
    // Two trusted plugins and two untrusted ones, all writing the same key names.
    const other = definePlugin({ name: 'other', version: '1.0.0', description: 'Another', capabilities: { kv: { data: keepsNothing } } })
    await load(counter(), other)
    await untrusted('alpha')
    await untrusted('beta')
    await own('counter').set('secret', 'counter')
    await own('other').set('secret', 'other')
    await sandboxCall(bridge(), 'alpha', 'kv.set', { key: 'secret', value: 'alpha' })
    await sandboxCall(bridge(), 'beta', 'kv.set', { key: 'secret', value: 'beta' })
    await own('counter').increment('hits')
    expect(await own('counter').get('secret')).toBe('counter')
    expect(await own('other').get('secret')).toBe('other')
    expect(await sandboxCall(bridge(), 'alpha', 'kv.get', { key: 'secret' })).toBe('alpha')
    expect(await sandboxCall(bridge(), 'beta', 'kv.get', { key: 'secret' })).toBe('beta')
    // Each lists, counts, deletes only its own.
    expect(await sandboxCall(bridge(), 'alpha', 'kv.list', {})).toMatchObject({ keys: [{ key: 'secret' }], cursor: null })
    expect(await own('other').get('hits')).toBeNull()
    expect(await sandboxCall(bridge(), 'beta', 'kv.increment', { key: 'hits' })).toBe(1)
    await sandboxCall(bridge(), 'beta', 'kv.delete', { key: 'secret' })
    expect(await sandboxCall(bridge(), 'alpha', 'kv.get', { key: 'secret' })).toBe('alpha')
    expect(await own('counter').get('secret')).toBe('counter')

    // The plugin is the one core made the context for: a plugin's code naming another in `ctx.plugin`, or making up a
    // context of its own, never reaches another's keys.
    const counterCtx = asPlugin(as(), 'counter')
    expect(() => pluginKv({ ...counterCtx, plugin: 'other' } as ServiceContext)).toThrow(/kv is a plugin's own/)
    expect(await pluginKv(Object.create(counterCtx, { plugin: { value: 'alpha' } }) as ServiceContext).get('secret')).toBe('counter')
    // The plugin's code run for whoever caused an event (`forPlugin`) has the same kv.
    expect(await pluginKv(forPlugin(as(), 'other')).get('secret')).toBe('other')
    // A user's keys are another place again: never in the plugin's own list or reads, nor another user's.
    const [ann, bob] = await test.db.insert(tables.users).values([{ email: 'ann@example.org', name: 'Ann' }, { email: 'bob@example.org', name: 'Bob' }]).returning()
    await own('counter').forUser(ann!.id).set('secret', 'ann')
    expect(await own('counter').get('secret')).toBe('counter')
    expect(await own('counter').forUser(bob!.id).get('secret')).toBeNull()
    expect(await own('other').forUser(ann!.id).get('secret')).toBeNull()
    expect((await own('counter').list()).keys.map(item => item.key)).toEqual(['hits', 'secret'])
    expect((await own('counter').forUser(ann!.id).list()).keys.map(item => item.key)).toEqual(['secret'])
    // No user is made up: an id that is no account is refused.
    await expect(own('counter').forUser('00000000-0000-4000-8000-0000000000ff').set('x', 1)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(() => own('counter').forUser('not-an-id')).toThrow(/A user is named by their account's id/)

    // Removing an untrusted plugin deletes only its keys.
    await removeUntrustedPlugin(as(), 'alpha', { confirm: 'alpha' })
    expect((await test.db.select({ plugin: tables.pluginKvData.plugin }).from(tables.pluginKvData)).map(row => row.plugin).sort()).toEqual(['beta', 'counter', 'counter', 'counter', 'other'])
  })

  it('exports and erases a user\'s keys with the user account', async () => {
    const shop = definePlugin({
      name: 'shop',
      version: '1.0.0',
      description: 'Keeps carts',
      retention: [{ key: 'carts', label: 'labels.carts', defaultDays: 30, minDays: 1 }],
      capabilities: { kv: { data: { purpose: 'labels.carts', personal: 'user', retention: 'carts' } } }
    } as never)
    await load(shop as never)
    const [ann, bob] = await test.db.insert(tables.users).values([{ email: 'ann@example.org', name: 'Ann' }, { email: 'bob@example.org', name: 'Bob' }]).returning()
    const kv = own('shop')
    await kv.forUser(ann!.id).set('cart', [{ product: 'mug', quantity: 2 }])
    await kv.forUser(ann!.id).increment('visits', 3)
    await kv.forUser(bob!.id).set('cart', [])
    await kv.set('stock', 12)

    // Found and exported with the person, by the account with their address.
    const found = await findPersonalData(as(), { email: 'ann@example.org' })
    expect(found.kinds.find(kind => kind.key === 'plugin-kv')).toMatchObject({
      label: 'privacy.kinds.pluginKv',
      erasable: true,
      records: [{ plugin: 'shop', key: 'cart', value: [{ product: 'mug', quantity: 2 }] }, { plugin: 'shop', key: 'visits', value: 3 }]
    })
    // Erased on their request, before their account goes, and nobody else's.
    expect((await erasePersonalData(as(), { email: 'ann@example.org' })).deleted).toMatchObject({ 'plugin-kv': 2, 'user-account': 1 })
    expect((await test.db.select().from(tables.pluginKvData)).map(row => row.userId === bob!.id ? 'bob' : row.key).sort()).toEqual(['bob', 'stock'])
    // Deleting the account (an admin's delete, or the person's own) deletes its keys with it.
    await deleteUser(as(), bob!.id)
    expect((await test.db.select().from(tables.pluginKvData)).map(row => row.key)).toEqual(['stock'])
    const [audited] = (await listAudit(as(), { action: 'privacy.erase' })).items
    expect(audited?.meta).toMatchObject({ deleted: { 'plugin-kv': 2 } })
  })

  it('purges by the declared retention kind', async () => {
    const shop = definePlugin({
      name: 'shop',
      version: '1.0.0',
      description: 'Keeps carts',
      retention: [{ key: 'carts', label: 'labels.carts', defaultDays: 30, minDays: 1 }],
      capabilities: { kv: { data: { purpose: 'labels.carts', personal: 'user', retention: 'carts' } } }
    } as never)
    await load(shop as never, counter())
    const [ann] = await test.db.insert(tables.users).values({ email: 'ann@example.org', name: 'Ann' }).returning()
    await own('shop').forUser(ann!.id).set('cart', ['mug'])
    await own('shop').set('fresh', 1)
    await own('shop').set('stale', 1)
    // An admin's own values for the plugin's admin page are core's, not the plugin's data: never purged (review F3).
    await writeAdminKvValue(test.db, 'shop', 'admin:settings', { greeting: 'Hallo' })
    // A plugin that declares no retention keeps its keys until it is uninstalled, however old.
    await own('counter').set('stale', 1)
    const days = (n: number) => sql`now() - ${`${n} days`}::interval`
    await test.db.update(tables.pluginKvData).set({ updatedAt: days(31) }).where(sql`${tables.pluginKvData.key} in ('stale', 'admin:settings') or ${tables.pluginKvData.userId} is not null`)
    expect(await purgeExpired(as())).toMatchObject({ 'shop.carts': 2 })
    expect((await test.db.select().from(tables.pluginKvData)).map(row => `${row.plugin} ${row.key}`).sort()).toEqual(['counter stale', 'shop admin:settings', 'shop fresh'])
    const [entry] = (await listAudit(as(), { action: 'retention.purge' })).items
    expect(entry).toMatchObject({ targetId: 'shop.carts', meta: { count: 2, capability: 'kv' } })
    // The period is the admin's: longer, and a key written 31 days ago stays.
    await updateRetention(as(), { days: { 'shop.carts': 60 } })
    await own('shop').set('stale', 1)
    await test.db.update(tables.pluginKvData).set({ updatedAt: days(31) }).where(eq(tables.pluginKvData.key, 'stale'))
    expect(await purgeExpired(as())).not.toHaveProperty('shop.carts')
    // Only the system or an admin runs them.
    await expect(purgeKvKeys(as('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('backs up a trusted plugin\'s keys when it is uninstalled, then deletes them, and nobody else\'s', async () => {
    const other = definePlugin({ name: 'other', version: '1.0.0', description: 'Another', capabilities: { kv: { data: keepsNothing } } })
    await load(counter(), other)
    await own('counter').set('kept', { a: 1 })
    await own('counter').increment('hits', 4)
    await own('other').set('kept', 'other')
    const backup = await uninstallPlugin(as(), 'counter', { confirm: 'counter' })
    const [saved] = await test.db.select().from(tables.pluginBackups).where(eq(tables.pluginBackups.id, backup.id))
    expect((saved!.data as { tables: Record<string, { key: string, value: unknown, counter: number | null }[]> }).tables.plugin_kv!.map(row => [row.key, row.counter ?? row.value])).toEqual([['hits', 4], ['kept', { a: 1 }]])
    expect((await test.db.select().from(tables.pluginKvData)).map(row => `${row.plugin} ${row.key}`)).toEqual(['other kept'])
  })

  it('backs up what an uninstall deletes, also a key written while it waited for the plugin switch (the concurrency pass)', async () => {
    await load(counter())
    await own('counter').set('kept', 1)
    // The uninstall waits at the plugins' lock; meanwhile the plugin (on and off again in that window) writes a key.
    const lock = await holdLock(test.db, 'plugins')
    const uninstalling = uninstallPlugin(as(), 'counter', { confirm: 'counter' })
    await lock.waiting(1)
    await test.db.insert(tables.pluginKvData).values({ plugin: 'counter', key: 'late', value: 2 })
    await lock.release()
    const backup = await uninstalling
    expect(backup.rows).toBe(2)
    const [saved] = await test.db.select().from(tables.pluginBackups).where(eq(tables.pluginBackups.id, backup.id))
    expect((saved!.data as { tables: Record<string, { key: string }[]> }).tables.plugin_kv!.map(row => row.key).sort()).toEqual(['kept', 'late'])
  })

  it('moves untrusted plugins\' kv into plugin_kv with its plugin and key (migration 0010)', async () => {
    await untrusted('alpha')
    await untrusted('beta')
    // The table as it was before the migration, with rows as the sandbox wrote them (its key pointed
    // at `uploaded_plugins`, `untrusted_plugins` since migration 0016).
    await test.db.execute(sql.raw(`CREATE TABLE "uploaded_plugin_data" (
      "plugin" text NOT NULL REFERENCES "untrusted_plugins"("name") ON DELETE cascade,
      "key" text NOT NULL,
      "value" jsonb NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "uploaded_plugin_data_plugin_key_pk" PRIMARY KEY("plugin","key"))`))
    await test.db.execute(sql`insert into uploaded_plugin_data (plugin, key, value, updated_at) values
      ('alpha', 'count', '2', '2026-10-01T10:00:00Z'),
      ('alpha', 'admin:settings', '{"greeting":"Hallo"}', '2026-10-02T10:00:00Z'),
      ('beta', 'count', '"seven"', '2026-10-03T10:00:00Z')`)
    const migration = readFileSync(new URL('../../../../kernel/db/migrations/0010_kv_uploaded_plugin_data_into_plugin_kv.sql', import.meta.url), 'utf8')
    for (const statement of migration.split('--> statement-breakpoint')) await test.db.execute(sql.raw(statement))

    const rows = await test.db.select().from(tables.pluginKvData).orderBy(tables.pluginKvData.plugin, tables.pluginKvData.key)
    expect(rows.map(row => ({ ...row, updatedAt: row.updatedAt.toISOString() }))).toEqual([
      { plugin: 'alpha', key: 'admin:settings', userId: null, value: { greeting: 'Hallo' }, counter: null, expiresAt: null, updatedAt: '2026-10-02T10:00:00.000Z' },
      { plugin: 'alpha', key: 'count', userId: null, value: 2, counter: null, expiresAt: null, updatedAt: '2026-10-01T10:00:00.000Z' },
      { plugin: 'beta', key: 'count', userId: null, value: 'seven', counter: null, expiresAt: null, updatedAt: '2026-10-03T10:00:00.000Z' }
    ])
    const [gone] = await test.db.execute<{ table: string | null }>(sql`select to_regclass('uploaded_plugin_data')::text as table`)
    expect(gone?.table).toBeNull()
    // Each plugin reads its own as before, through the bridge.
    expect(await sandboxCall(bridge(), 'alpha', 'kv.get', { key: 'count' })).toBe(2)
    expect(await sandboxCall(bridge(), 'beta', 'kv.get', { key: 'count' })).toBe('seven')
  })
})
