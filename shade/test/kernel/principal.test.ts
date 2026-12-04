import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { moduleActor, programActor, SYSTEM_ACTOR_ID, type Actor } from '../../kernel/actor.ts'
import { actingAs, asModule, bindPrincipal, closeStep, forModule, inStep, inTransaction, openStep, moduleReaderContext, principalOf, rootContext, stepCache, systemContext, withDb, type ServiceContext } from '../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../kernel/db/testing.ts'
import { testContext } from '../testing/context.ts'

/*
 * The principal of a context (decision 0010 point 1, decision 0019 point 8.3): recorded by the kernel when it makes the
 * context, found along the prototypes, frozen, and never taken from a property code can set. And what the kernel keeps
 * for one request or job step (`openStep`, `stepCache`): read once, gone with the step.
 */

const editor: Actor = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Eda' }
const admin: Actor = { id: '22222222-2222-4222-8222-222222222222', role: 'admin', name: 'Ann' }
const base = (): ServiceContext => ({ db: {} as never, actor: null, via: 'admin' } as unknown as ServiceContext)

describe('the principal of a context', () => {
  it('is recorded once for a request, frozen, and refuses an assignment on it or on any context made from it', () => {
    const request = bindPrincipal(openStep(base()), { ...editor, token: { kind: 'automation', actions: ['media.read'] } })
    const principal = principalOf(request)!
    expect(principal.actor).toMatchObject({ id: editor.id, role: 'editor', token: { kind: 'automation', actions: ['media.read'] } })
    expect(principal.holders).toEqual(['token', 'member'])
    expect(principal.surfaces).toEqual(['admin'])
    expect(Object.isFrozen(principal)).toBe(true)
    expect(Object.isFrozen(principal.actor)).toBe(true)
    expect(Object.isFrozen(principal.actor!.token)).toBe(true)
    expect(Object.isFrozen(principal.actor!.token!.actions)).toBe(true)
    expect(request.actor).toBe(principal.actor)
    expect(() => {
      request.actor = admin
    }).toThrow(TypeError)
    const shop = forModule(request, 'shop')
    expect(() => {
      shop.actor = admin
    }).toThrow(TypeError)
    expect(() => {
      (principal.actor as { role: string }).role = 'admin'
    }).toThrow(TypeError)
    // A second principal for the same request, or for a context made from it, is refused: one per request.
    expect(() => bindPrincipal(request, admin)).toThrow(/already/)
    expect(() => bindPrincipal(Object.create(shop) as ServiceContext, admin)).toThrow(/already/)
  })

  it('is not what a context made by hand says: a property over it is ignored, a copy has none', () => {
    const request = bindPrincipal(openStep(base()), editor)
    const shop = forModule(request, 'shop')
    const forged = Object.create(shop, { actor: { value: admin } }) as ServiceContext
    expect(forged.actor).toBe(admin)
    expect(principalOf(forged)!.actor).toMatchObject({ id: editor.id, role: 'editor' })
    expect(principalOf({ ...shop })).toBeNull()
    // A context a test or a script makes by hand has none: what reads the principal falls back to its actor.
    expect(principalOf(testContext({} as never))).toBeNull()
  })

  it('anonymous is a principal too: a request nobody signed in for stays anonymous', () => {
    const request = bindPrincipal(openStep(base()), null)
    expect(principalOf(request)).toEqual({ actor: null, holders: [], surfaces: [], tenant: 'main' })
    const forged = Object.create(request, { actor: { value: admin } }) as ServiceContext
    expect(principalOf(forged)!.actor).toBeNull()
  })

  it('follows the kernel\'s own contexts: the plugin\'s, the system\'s, a reader\'s, a transaction\'s and an acting member\'s', () => {
    const request = bindPrincipal(openStep(base()), editor)
    expect(principalOf(forModule(request, 'shop'))!.actor).toMatchObject({ id: editor.id })
    expect(principalOf(forModule(asModule(request, 'other'), 'shop'))!.actor).toMatchObject({ role: 'package', plugin: 'shop' })
    expect(principalOf(asModule(request, 'shop'))).toMatchObject({ actor: { role: 'package', plugin: 'shop' }, holders: ['package'] })
    expect(principalOf(moduleReaderContext(request, 'shop'))!.actor).toMatchObject({ role: 'package', readOnly: true })
    expect(principalOf(systemContext(request, 'retention'))).toMatchObject({ actor: { role: 'system', name: 'system: retention' }, holders: ['system'] })
    expect(principalOf(rootContext({} as never, 'trigger'))!.actor).toMatchObject({ role: 'system', id: SYSTEM_ACTOR_ID })
    expect(principalOf(withDb(asModule(request, 'shop'), {} as never))!.actor).toMatchObject({ role: 'package' })
    const member = actingAs(asModule(request, 'shop'), admin, 'admin')
    expect(principalOf(member)).toMatchObject({ actor: { id: admin.id, role: 'admin' }, holders: ['admin'] })
    expect(member.via).toBe('admin')
    expect(principalOf(bindPrincipal(openStep(base()), programActor('crm', ['media.read'])))).toMatchObject({ holders: ['program'], actor: { uses: ['media.read'] } })
    expect(principalOf(bindPrincipal(openStep(base()), moduleActor('shop')))!.holders).toEqual(['package'])
  })
})

describe('what a request or a job step keeps (stepCache)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  const counted = () => {
    let reads = 0
    return { load: async () => ++reads, reads: () => reads }
  }

  it('reads once in a step, for every context made from it, and again in the next step', async () => {
    const cache = stepCache<number>()
    const { load, reads } = counted()
    const step = openStep(testContext(test.db))
    expect(await cache.read(step, 'shop', load)).toBe(1)
    expect(await cache.read(asModule(step, 'shop'), 'shop', load)).toBe(1)
    expect(await cache.read(withDb(step, test.db), 'shop', load)).toBe(1)
    expect(await cache.read(step, 'other', load)).toBe(2)
    expect(await cache.read(openStep(testContext(test.db)), 'shop', load)).toBe(3)
    expect(reads()).toBe(3)
  })

  it('keeps nothing without a step: a process, a long-lived connection, a copy a plugin made', async () => {
    const cache = stepCache<number>()
    const { load } = counted()
    const step = openStep(testContext(test.db))
    await cache.read(step, 'shop', load)
    expect(await cache.read(testContext(test.db), 'shop', load)).toBe(2)
    expect(await cache.read({ ...step }, 'shop', load)).toBe(3)
  })

  it('forgets on a write, one key or all, and never keeps what a transaction read', async () => {
    const cache = stepCache<number>()
    const { load } = counted()
    const step = openStep(testContext(test.db))
    await cache.read(step, 'shop', load)
    await cache.read(step, 'other', load)
    cache.forget(asModule(step, 'shop'), 'shop')
    expect(await cache.read(step, 'shop', load)).toBe(3)
    expect(await cache.read(step, 'other', load)).toBe(2)
    cache.forget(step)
    expect(await cache.read(step, 'other', load)).toBe(4)
    // A read inside a transaction may see what the transaction wrote, and the transaction may roll back.
    cache.forget(step)
    await inTransaction(step, async (tx) => {
      await tx.db.execute(sql`select 1`)
      expect(await cache.read(tx, 'shop', load)).toBe(5)
      expect(await cache.read(tx, 'shop', load)).toBe(6)
    })
    // Nor what the step kept before: a transaction may have changed it (a capability switched in it), so it reads live.
    expect(await cache.read(step, 'shop', load)).toBe(7)
    await inTransaction(step, async tx => expect(await cache.read(tx, 'shop', load)).toBe(8))
    expect(await cache.read(step, 'shop', load)).toBe(7)
  })

  it('ends with its request or job try: a context kept past it reads every time', async () => {
    const cache = stepCache<number>()
    const { load, reads } = counted()
    const step = openStep(testContext(test.db))
    const plugin = asModule(step, 'shop')
    await cache.read(step, 'shop', load)
    expect(await cache.read(plugin, 'shop', load)).toBe(1)
    closeStep(step)
    expect(await cache.read(plugin, 'shop', load)).toBe(2)
    expect(await cache.read(step, 'shop', load)).toBe(3)
    // One call reading twice still reads once, in a step of its own.
    const once = inStep(plugin)
    expect(once).not.toBe(plugin)
    expect(await cache.read(once, 'shop', load)).toBe(4)
    expect(await cache.read(once, 'shop', load)).toBe(4)
    expect(reads()).toBe(4)
  })

  it('forgets a read that failed', async () => {
    const cache = stepCache<number>()
    const step = openStep(testContext(test.db))
    await expect(cache.read(step, 'shop', async () => {
      throw new Error('down')
    })).rejects.toThrow('down')
    expect(await cache.read(step, 'shop', async () => 1)).toBe(1)
  })
})
