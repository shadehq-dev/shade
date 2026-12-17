import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { afterCommit, asModule, forModule, inTransaction, moduleOfContext, principalOf, requireModuleOfContext, rootContext, systemContext, withDb, type ServiceContext } from '../../kernel/context.ts'
import { scopeOf } from '../../kernel/data/scoped.ts'
import { createTestDatabase, type TestDatabase } from '../../kernel/db/testing.ts'
import type { Action } from '../../kernel/actions.ts'
import { can, systemActions } from '../../kernel/permissions.ts'
import { systemActor } from '../../kernel/actor.ts'
import { log } from '../../kernel/log.ts'
import { trace } from '../../kernel/trace.ts'
import { registerServicePorts } from '../../kernel/service-ports.ts'
import type { FilesDriver } from '../../kernel/ports.ts'

describe('a context on a transaction', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.execute(sql`create table notes (text text not null)`)
  })
  afterEach(async () => {
    await test.drop()
  })

  /** A module's context with a lazy part, as core makes them: reading `files` counts. */
  const plugin = () => {
    let opened = 0
    const base = { db: test.db, actor: null, via: 'test' } as unknown as ServiceContext
    Object.defineProperty(base, 'files', {
      get: () => {
        opened++
        return {}
      },
      enumerable: true
    })
    return { ctx: asModule(base, 'shop'), opened: () => opened }
  }
  const notes = async () => (await test.owner.execute<{ text: string }>(sql`select text from notes`)).map(row => row.text)

  it('keeps the plugin, and leaves the lazy parts lazy', async () => {
    const { ctx, opened } = plugin()
    await inTransaction(ctx, async (txCtx) => {
      expect(moduleOfContext(txCtx)).toBe('shop')
      expect(txCtx.db).not.toBe(test.db)
      expect(opened()).toBe(0)
    })
    expect(moduleOfContext(withDb(ctx, test.db))).toBe('shop')
  })

  it('keeps what was written exactly when the transaction is', async () => {
    const { ctx } = plugin()
    expect(await inTransaction(ctx, async (txCtx) => {
      await txCtx.db.execute(sql`insert into notes values ('kept')`)
      return 'done'
    })).toBe('done')
    await expect(inTransaction(ctx, async (txCtx) => {
      await txCtx.db.execute(sql`insert into notes values ('rolled back')`)
      throw new Error('the change failed')
    })).rejects.toThrow('the change failed')
    expect(await notes()).toEqual(['kept'])
  })

  it('runs what afterCommit was given once the change is kept, and drops it when it is not', async () => {
    const { ctx } = plugin()
    const seen: string[][] = []
    const told = () => notes().then(rows => void seen.push(rows))
    await inTransaction(ctx, async (txCtx) => {
      await txCtx.db.execute(sql`insert into notes values ('order')`)
      await afterCommit(txCtx, told)
      // A copy of the context on the same transaction finds the same steps.
      await afterCommit(withDb(ctx, txCtx.db), told)
      expect(seen).toEqual([])
    })
    // From outside the transaction: run after the commit, so the order is there.
    expect(seen).toEqual([['order'], ['order']])

    await expect(inTransaction(ctx, async (txCtx) => {
      await afterCommit(txCtx, () => void seen.push(['rolled back']))
      throw new Error('the change failed')
    })).rejects.toThrow()
    expect(seen).toHaveLength(2)

    // A savepoint's steps wait for the outer commit, and go with the savepoint when it rolls back.
    const order: string[] = []
    await inTransaction(ctx, async (txCtx) => {
      await inTransaction(txCtx, async inner => afterCommit(inner, () => void order.push('kept savepoint')))
      await inTransaction(txCtx, async (inner) => {
        await afterCommit(inner, () => void order.push('failed savepoint'))
        throw new Error('no')
      }).catch(() => null)
      expect(order).toEqual([])
    })
    expect(order).toEqual(['kept savepoint'])

    // On no transaction: at once. On one opened by hand: refused, as SHADE can't know when it commits.
    await afterCommit(ctx, () => void order.push('now'))
    expect(order).toEqual(['kept savepoint', 'now'])
    await expect(test.db.transaction(tx => afterCommit(withDb(ctx, tx), () => undefined))).rejects.toThrow('open it with inTransaction')
  })
})

describe('the handle each context gets from the kernel', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('scopes the system\'s to the kernel and a plugin\'s to the plugin, in the one tenant, and records the tenant', () => {
    const root = rootContext(test.db, 'rebuild')
    expect(scopeOf(root.db)).toEqual({ owner: 'kernel', tenant: 'main' })
    expect(principalOf(root)?.tenant).toBe('main')
    const shop = forModule(root, 'shop')
    expect(scopeOf(shop.db)).toEqual({ owner: 'package:shop', tenant: 'main' })
    expect(scopeOf(asModule(root, 'shop').db)).toEqual({ owner: 'package:shop', tenant: 'main' })
    expect(scopeOf(systemContext(shop, 'tidy').db)).toEqual({ owner: 'kernel', tenant: 'main' })
  })
})

describe('systemContext over a plugin’s context', () => {
  it('is no plugin’s: core’s own work never carries the plugin it was called in', () => {
    const base = { db: {}, actor: null, via: 'test' } as unknown as ServiceContext
    for (const moduleCtx of [asModule(base, 'shop'), forModule(base, 'shop')]) {
      const system = systemContext(moduleCtx, 'mail', moduleCtx.via)
      expect(system.actor?.role).toBe('system')
      expect(moduleOfContext(system)).toBeNull()
      expect(system.plugin).toBeUndefined()
      // What derives from it stays the system's, and the module's own context stays the module's.
      expect(moduleOfContext(withDb(system, base.db))).toBeNull()
      expect(moduleOfContext(moduleCtx)).toBe('shop')
    }
  })
})

describe('requireModuleOfContext', () => {
  const base = { actor: null, via: 'test' } as unknown as ServiceContext

  it('gives the plugin a context was made for, also on one derived from it', () => {
    const ctx = asModule(base, 'shop')
    expect(requireModuleOfContext(ctx, 'nextNumber')).toBe('shop')
    expect(requireModuleOfContext(Object.create(ctx) as ServiceContext, 'nextNumber')).toBe('shop')
  })

  it('refuses the contexts core made for itself and one a plugin made up, naming what asked', () => {
    const message = (what: string) => `${what} needs the context SHADE gave the plugin’s code: not one made up`
    expect(() => requireModuleOfContext(base, 'nextNumber')).toThrow(message('nextNumber'))
    expect(() => requireModuleOfContext({ ...base, plugin: 'shop' }, 'lockKey')).toThrow(message('lockKey'))
    expect(() => requireModuleOfContext(systemContext(asModule(base, 'shop'), 'sweep'), 'hold')).toThrow(message('hold'))
  })
})

describe('rootContext', () => {
  const db = {} as never

  it('acts as the system, named for the work, with the kernel’s logger and tracer and no plugin', () => {
    const ctx = rootContext(db, 'rebuild')
    expect(ctx.db).toBe(db)
    expect(ctx.actor).toEqual(systemActor('rebuild'))
    expect(ctx.actor?.name).toBe('system: rebuild')
    expect(ctx.via).toBe('cli')
    expect(ctx.log).toBe(log)
    expect(ctx.trace).toBe(trace)
    expect(moduleOfContext(ctx)).toBeNull()
    expect(ctx.plugin).toBeUndefined()
  })

  it('holds what the system holds and nothing a plugin or a person would', () => {
    const ctx = rootContext(db, 'plugin roles')
    for (const action of systemActions()) expect(can(ctx.actor, action as Action)).toBe(true)
    expect(can(ctx.actor, 'team.manage')).toBe(false)
    // The same answers as the actor the hand-built contexts held.
    for (const action of ['content.read', 'email.send', 'packages.manage', 'team.manage', 'media.delete'] as const) {
      expect(can(ctx.actor, action)).toBe(can(systemActor('plugin roles'), action))
    }
  })

  it('takes the other ports given, and the way in when one is given', () => {
    const ctx = rootContext(db, 'process shop:sync', {
      requestId: 'req-1',
      via: 'api'
    })
    expect(ctx.requestId).toBe('req-1')
    expect(ctx.via).toBe('api')
    expect(moduleOfContext(withDb(ctx, db))).toBeNull()
  })

  it('carries the service ports a module registered, lazily, on the module\'s context only (RS10f)', () => {
    // The kernel's context names no module: the ports are in the kernel's registry, a getter staying lazy.
    let opened = 0
    registerServicePorts({
      get files() {
        opened++
        return {} as FilesDriver
      }
    })
    try {
      const core = rootContext(db, 'process shop:sync')
      expect(opened).toBe(0)
      // A module's context carries the port as the SDK's `ctx.files` promises, reading the registry.
      const module = forModule(core, 'shop')
      expect(opened).toBe(0)
      void (module as unknown as { files: FilesDriver }).files
      expect(opened).toBe(1)
      // What derives from it keeps the port lazy, and is still the module's.
      const derived = withDb(module, db)
      expect(opened).toBe(1)
      expect(moduleOfContext(derived)).toBe('shop')
      // Core's own context does not carry it: the context names no module.
      expect('files' in core).toBe(false)
    } finally {
      registerServicePorts({ files: undefined })
    }
  })

  it('never takes the actor, the database or a plugin from the ports', () => {
    const ctx = rootContext(db, 'x', { actor: { id: 'a', role: 'admin', name: 'Admin' }, db: {}, plugin: 'shop' } as never)
    expect(ctx.actor?.role).toBe('system')
    expect(ctx.db).toBe(db)
    expect(moduleOfContext(ctx)).toBeNull()
  })

  it('is built by the kernel as a context core made: it asks nothing of a plugin', () => {
    expect(() => requireModuleOfContext(rootContext(db, 'x'), 'hold')).toThrow('hold needs the context SHADE gave')
  })
})
