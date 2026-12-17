// Every feature's manifest part, and with them kv's capability and privacy entry (decisions 0011, 0017).
import '../../../../../exports/manifest-parts.ts'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { forModule, asModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { defineModule, loadModules, setUntrustedModules } from '../../../../../kernel/modules/index.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { listAudit } from '../../../../../modules/audit/audit/server/audit.ts'
import { setOptionalCapability } from '../../../../../modules/packages/packages/server/capabilities.ts'
import { installSandboxPackage, listUntrustedModuleRows, removeUntrustedModule, sandboxCall, untrustedModuleOf, updateUntrustedModuleSettings } from '../../../../../modules/packages/packages/server/untrusted.ts'
import { erasePersonalData, findPersonalData } from '../../../../../features/privacy/server/privacy.ts'
import { purgeExpired, updateRetention } from '../../../../../features/retention/server/retention.ts'
import { deleteAccount } from '../../../../../modules/accounts/accounts/server/accounts.ts'
import { uninstallModule } from '../../../../../modules/packages/packages/server/turn-off.ts'
import { moduleKv } from '../../../../../modules/kv/kv/server/kv.ts'
import { readCounter } from '../../../../../kernel/counters/index.ts'
import { purgeKvKeys } from '../../../../../modules/kv/kv/server/purge.ts'
import { writeAdminKvValue } from '../../../../../modules/kv/kv/server/admin-values.ts'
import { recordSpans } from '../../../../testing/trace.ts'
import { holdLock } from '../../../../testing/locks.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * kv for every module (decision 0013 point 14; decision 0007 point 4; module platform design §4.9, §8): one service for
 * trusted modules (`moduleKv`) and untrusted ones (the bridge's `kv.*`), with the same checks and quotas.
 */

const noSandbox = { route: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), event: async () => {}, health: async () => ({ ok: true }), schedule: async () => {} }
const keepsNothing = { purpose: 'labels.cards', personal: 'none' } as const

describe('moduleKv (decision 0013)', () => {
  let test: TestDatabase
  const vault = createVault('kv-test-secret-0123456789abcdef-0123456789')
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setUntrustedModules([])
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    setUntrustedModules([])
    for (const table of [tables.moduleKvData, tables.counters, tables.untrustedModules, tables.modules, tables.moduleCapabilities, tables.moduleRefusals, tables.accounts, tables.auditLog]) await test.owner.delete(table)
    await updateUntrustedModuleSettings(as(), { allowUntrusted: true })
  })

  const as = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, { actor: testActor(role), vault })
  const bridge = () => ({ db: test.db, vault }) as never

  /** Trusted modules (development folders) with these kv declarations. */
  async function load(...plugins: ReturnType<typeof defineModule>[]) {
    await loadModules(plugins, { db: test.db, migrate: false, modulesDir: '.' })
  }
  const counter = (kv: Record<string, unknown> = { data: keepsNothing }) =>
    defineModule({ name: 'counter', version: '1.0.0', description: 'Counts', capabilities: { kv } as never })
  /** The trusted module's own context, as core makes it for its routes and schedules. */
  const own = (plugin = 'counter') => moduleKv(asModule(as(), plugin))

  /** An untrusted module with kv, installed, switched on (the bridge answers only a module that is on) and in the sandbox's list. */
  async function untrusted(name: string, capabilities: Record<string, unknown> = { kv: { data: keepsNothing } }) {
    await installSandboxPackage(as(), {
      file: { format: 1, formatVersion: 2, name, version: '1.0.0', description: 'Keeps things', capabilities, routes: [], code: 'export default { fetch() { return new Response("{}") } }' },
      confirm: name
    })
    await test.owner.insert(tables.modules).values({ name, enabled: true, settings: {} }).onConflictDoUpdate({ target: tables.modules.name, set: { enabled: true } })
    setUntrustedModules((await listUntrustedModuleRows(test)).map(row => untrustedModuleOf(row, noSandbox)))
  }

  it('makes each call of a trusted module kv a span with the module, never the key or the value (decision 0018 point 11.3)', async () => {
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

  it('gives a trusted module its own get, set, delete, list and increment, and expires a key set with ttlMs', async () => {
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
    await test.owner.update(tables.moduleKvData).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.moduleKvData.key, 'session'))
    expect(await kv.get('session')).toBeNull()
    expect((await kv.list({ prefix: 'sess' })).keys).toEqual([])
    // Counting on an expired key starts again.
    await kv.set('burst', 'x', { ttlMs: 60_000 })
    await test.owner.update(tables.moduleKvData).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.moduleKvData.key, 'burst'))
    expect(await kv.increment('burst', 5)).toBe(5)
    expect(await purgeKvKeys(as())).toEqual({ expired: 1 })
    expect((await test.owner.select().from(tables.moduleKvData).where(eq(tables.moduleKvData.key, 'session')))).toEqual([])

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
    expect(results.filter(result => result.status === 'rejected').map(result => (result as PromiseRejectedResult).reason)).toEqual(Array.from({ length: 5 }, () => expect.objectContaining({ code: 'CONFLICT', message: 'The module\'s kv is full (5 keys)' })))
    expect(await test.owner.$count(tables.moduleKvData, eq(tables.moduleKvData.module, 'counter'))).toBe(5)
    // The kv-keys counter kept on write says the same: five keys of the module.
    expect(await readCounter(test.db, 'counter', 'kv-keys')).toBe(5)
    // Keys it has still change, and a deleted or expired key gives its place back.
    const kept = (await kv.list()).keys.map(item => item.key)
    await kv.set(kept[0]!, 'changed')
    await kv.delete(kept[1]!)
    await kv.set('new-one', 1)
    await expect(kv.set('one-more', 1)).rejects.toMatchObject({ code: 'CONFLICT' })
    await test.owner.update(tables.moduleKvData).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.moduleKvData.key, 'new-one'))
    await kv.set('one-more', 1)
    // An account's keys count toward the module's quota.
    const [ann] = await test.owner.insert(tables.accounts).values({ email: 'ann@example.org', name: 'Ann' }).returning()
    await expect(kv.forAccount(ann!.id).set('cart', [])).rejects.toMatchObject({ code: 'CONFLICT' })

    // An untrusted module is held to its own declaration the same way, by default 256 KB a value.
    await untrusted('cards', { kv: { data: keepsNothing, maxKeys: 2 } })
    await sandboxCall(bridge(), 'cards', 'kv.set', { key: 'a', value: 1 })
    await sandboxCall(bridge(), 'cards', 'kv.increment', { key: 'b' })
    await expect(sandboxCall(bridge(), 'cards', 'kv.set', { key: 'c', value: 1 })).rejects.toMatchObject({ code: 'CONFLICT', message: 'The module\'s kv is full (2 keys)' })
    await expect(sandboxCall(bridge(), 'cards', 'kv.set', { key: 'a', value: 'x'.repeat(256 * 1024) })).rejects.toMatchObject({ code: 'VALIDATION', message: 'The value is larger than 256 KB' })
  })

  it('lets exactly the quota through under 16 writers on one module\'s kv at once (RS5h)', async () => {
    await load(counter({ data: keepsNothing, maxKeys: 6 }))
    const kv = own()
    const results = await Promise.allSettled(Array.from({ length: 16 }, (_, i) => kv.set(`race/${i}`, i)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(6)
    expect(results.filter(result => result.status === 'rejected').map(result => (result as PromiseRejectedResult).reason))
      .toEqual(Array.from({ length: 10 }, () => expect.objectContaining({ code: 'CONFLICT', message: 'The module\'s kv is full (6 keys)' })))
    expect(await readCounter(test.db, 'counter', 'kv-keys')).toBe(6)
    expect(await test.owner.$count(tables.moduleKvData, eq(tables.moduleKvData.module, 'counter'))).toBe(6)
  })

  it('checks the kv capability on every call, for both kinds of module', async () => {
    const without = defineModule({ name: 'plain', version: '1.0.0', description: 'No kv', capabilities: {} })
    const maybe = defineModule({ name: 'maybe', version: '1.0.0', description: 'kv if allowed', capabilities: { kv: { need: 'optional', data: keepsNothing } } })
    await load(without, maybe)
    await expect(own('plain').get('x')).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The plain module does not have the kv capability (not declared)' })
    // Optional and left off: refused until an admin switches it on, and again once switched off.
    const kv = own('maybe')
    await expect(kv.set('x', 1)).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The maybe module does not have the kv capability (skipped: switched off by an admin)' })
    await setOptionalCapability(as(), 'maybe', 'kv', { on: true })
    await kv.set('x', 1)
    expect(await kv.get('x')).toBe(1)
    await setOptionalCapability(as(), 'maybe', 'kv', { on: false })
    await expect(kv.get('x')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Core's own context is no module's: kv is a module's own.
    expect(() => moduleKv(as())).toThrow(/kv is a module's own/)

    // An untrusted module without kv in its declaration (a new sandbox package may leave it out): refused, counted.
    await untrusted('quiet', { http: {} })
    for (const method of ['kv.get', 'kv.set', 'kv.list', 'kv.delete', 'kv.increment']) {
      await expect(sandboxCall(bridge(), 'quiet', method, { key: 'x', value: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The quiet module does not have the kv capability (not declared)' })
    }
    const [counted] = await test.owner.select().from(tables.moduleRefusals).where(eq(tables.moduleRefusals.module, 'quiet'))
    expect(counted).toMatchObject({ count: 5, lastAction: 'capability.kv' })
  })

  it('keeps one module from another\'s keys', async () => {
    // Two trusted modules and two untrusted ones, all writing the same key names.
    const other = defineModule({ name: 'other', version: '1.0.0', description: 'Another', capabilities: { kv: { data: keepsNothing } } })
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

    // The module is the one core made the context for: a module's code naming another in `ctx.plugin`, or making up a
    // context of its own, never reaches another's keys.
    const counterCtx = asModule(as(), 'counter')
    expect(() => moduleKv({ ...counterCtx, plugin: 'other' } as ServiceContext)).toThrow(/kv is a module's own/)
    expect(await moduleKv(Object.create(counterCtx, { plugin: { value: 'alpha' } }) as ServiceContext).get('secret')).toBe('counter')
    // The module's code run for whoever caused an event (`forModule`) has the same kv.
    expect(await moduleKv(forModule(as(), 'other')).get('secret')).toBe('other')
    // An account's keys are another place again: never in the module's own list or reads, nor another account's.
    const [ann, bob] = await test.owner.insert(tables.accounts).values([{ email: 'ann@example.org', name: 'Ann' }, { email: 'bob@example.org', name: 'Bob' }]).returning()
    await own('counter').forAccount(ann!.id).set('secret', 'ann')
    expect(await own('counter').get('secret')).toBe('counter')
    expect(await own('counter').forAccount(bob!.id).get('secret')).toBeNull()
    expect(await own('other').forAccount(ann!.id).get('secret')).toBeNull()
    expect((await own('counter').list()).keys.map(item => item.key)).toEqual(['hits', 'secret'])
    expect((await own('counter').forAccount(ann!.id).list()).keys.map(item => item.key)).toEqual(['secret'])
    // No account is made up: an id that is no account is refused.
    await expect(own('counter').forAccount('00000000-0000-4000-8000-0000000000ff').set('x', 1)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(() => own('counter').forAccount('not-an-id')).toThrow(/An account is named by their account's id/)

    // Removing an untrusted module deletes only its keys.
    await removeUntrustedModule(as(), 'alpha', { confirm: 'alpha' })
    expect((await test.owner.select({ plugin: tables.moduleKvData.module }).from(tables.moduleKvData)).map(row => row.plugin).sort()).toEqual(['beta', 'counter', 'counter', 'counter', 'other'])
  })

  it('exports and erases an account\'s keys with the account', async () => {
    const shop = defineModule({
      name: 'shop',
      version: '1.0.0',
      description: 'Keeps carts',
      retention: [{ key: 'carts', label: 'labels.carts', defaultDays: 30, minDays: 1 }],
      capabilities: { kv: { data: { purpose: 'labels.carts', personal: 'account', retention: 'carts' } } }
    } as never)
    await load(shop as never)
    const [ann, bob] = await test.owner.insert(tables.accounts).values([{ email: 'ann@example.org', name: 'Ann' }, { email: 'bob@example.org', name: 'Bob' }]).returning()
    const kv = own('shop')
    await kv.forAccount(ann!.id).set('cart', [{ product: 'mug', quantity: 2 }])
    await kv.forAccount(ann!.id).increment('visits', 3)
    await kv.forAccount(bob!.id).set('cart', [])
    await kv.set('stock', 12)

    // Found and exported with the person, by the account with their address.
    const found = await findPersonalData(as(), { email: 'ann@example.org' })
    expect(found.kinds.find(kind => kind.key === 'plugin-kv')).toMatchObject({
      label: 'privacy.kinds.moduleKv',
      erasable: true,
      records: [{ plugin: 'shop', key: 'cart', value: [{ product: 'mug', quantity: 2 }] }, { plugin: 'shop', key: 'visits', value: 3 }]
    })
    // Erased on their request, before their account goes, and nobody else's.
    expect((await erasePersonalData(as(), { email: 'ann@example.org' })).deleted).toMatchObject({ 'plugin-kv': 2, 'account-account': 1 })
    expect((await test.owner.select().from(tables.moduleKvData)).map(row => row.accountId === bob!.id ? 'bob' : row.key).sort()).toEqual(['bob', 'stock'])
    // Deleting the account (an admin's delete, or the person's own) deletes its keys with it.
    await deleteAccount(as(), bob!.id)
    expect((await test.owner.select().from(tables.moduleKvData)).map(row => row.key)).toEqual(['stock'])
    const [audited] = (await listAudit(as(), { action: 'privacy.erase' })).items
    expect(audited?.meta).toMatchObject({ deleted: { 'plugin-kv': 2 } })
  })

  it('purges by the declared retention kind', async () => {
    const shop = defineModule({
      name: 'shop',
      version: '1.0.0',
      description: 'Keeps carts',
      retention: [{ key: 'carts', label: 'labels.carts', defaultDays: 30, minDays: 1 }],
      capabilities: { kv: { data: { purpose: 'labels.carts', personal: 'account', retention: 'carts' } } }
    } as never)
    await load(shop as never, counter())
    const [ann] = await test.owner.insert(tables.accounts).values({ email: 'ann@example.org', name: 'Ann' }).returning()
    await own('shop').forAccount(ann!.id).set('cart', ['mug'])
    await own('shop').set('fresh', 1)
    await own('shop').set('stale', 1)
    // An admin's own values for the module's admin page are core's, not the module's data: never purged (review F3).
    await writeAdminKvValue(test, 'shop', 'admin:settings', { greeting: 'Hallo' })
    // A module that declares no retention keeps its keys until it is uninstalled, however old.
    await own('counter').set('stale', 1)
    const days = (n: number) => sql`now() - ${`${n} days`}::interval`
    await test.owner.update(tables.moduleKvData).set({ updatedAt: days(31) }).where(sql`${tables.moduleKvData.key} in ('stale', 'admin:settings') or ${tables.moduleKvData.accountId} is not null`)
    expect(await purgeExpired(as())).toMatchObject({ 'shop.carts': 2 })
    expect((await test.owner.select().from(tables.moduleKvData)).map(row => `${row.module} ${row.key}`).sort()).toEqual(['counter stale', 'shop admin:settings', 'shop fresh'])
    const [entry] = (await listAudit(as(), { action: 'retention.purge' })).items
    expect(entry).toMatchObject({ targetId: 'shop.carts', meta: { count: 2, capability: 'kv' } })
    // The period is the admin's: longer, and a key written 31 days ago stays.
    await updateRetention(as(), { days: { 'shop.carts': 60 } })
    await own('shop').set('stale', 1)
    await test.owner.update(tables.moduleKvData).set({ updatedAt: days(31) }).where(eq(tables.moduleKvData.key, 'stale'))
    expect(await purgeExpired(as())).not.toHaveProperty('shop.carts')
    // Only the system or an admin runs them.
    await expect(purgeKvKeys(as('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('backs up a trusted module\'s keys when it is uninstalled, then deletes them, and nobody else\'s', async () => {
    const other = defineModule({ name: 'other', version: '1.0.0', description: 'Another', capabilities: { kv: { data: keepsNothing } } })
    await load(counter(), other)
    await own('counter').set('kept', { a: 1 })
    await own('counter').increment('hits', 4)
    await own('other').set('kept', 'other')
    const backup = await uninstallModule(as(), 'counter', { confirm: 'counter' })
    const [saved] = await test.owner.select().from(tables.moduleBackups).where(eq(tables.moduleBackups.id, backup.id))
    expect((saved!.data as { tables: Record<string, { key: string, value: unknown, counter: number | null }[]> }).tables.module_kv!.map(row => [row.key, row.counter ?? row.value])).toEqual([['hits', 4], ['kept', { a: 1 }]])
    expect((await test.owner.select().from(tables.moduleKvData)).map(row => `${row.module} ${row.key}`)).toEqual(['other kept'])
  })

  it('backs up what an uninstall deletes, also a key written while it waited for the module switch (the concurrency pass)', async () => {
    await load(counter())
    await own('counter').set('kept', 1)
    // The uninstall waits at the modules' lock; meanwhile the module (on and off again in that window) writes a key.
    const lock = await holdLock(test.db, 'packages')
    const uninstalling = uninstallModule(as(), 'counter', { confirm: 'counter' })
    await lock.waiting(1)
    await test.owner.insert(tables.moduleKvData).values({ module: 'counter', key: 'late', value: 2 })
    await lock.release()
    const backup = await uninstalling
    expect(backup.rows).toBe(2)
    const [saved] = await test.owner.select().from(tables.moduleBackups).where(eq(tables.moduleBackups.id, backup.id))
    expect((saved!.data as { tables: Record<string, { key: string }[]> }).tables.module_kv!.map(row => row.key).sort()).toEqual(['kept', 'late'])
  })
})
