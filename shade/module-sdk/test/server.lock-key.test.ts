import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forModule, inTransaction, type ServiceContext, withDb } from '../../kernel/context.ts'
import { advisoryLock } from '../../kernel/db/locks.ts'
import { createTestDatabase, type TestDatabase } from '../../kernel/db/testing.ts'
import { log } from '../../kernel/log.ts'
import { trace } from '../../kernel/trace.ts'
import { lockKey } from '../server.ts'
import { asTestContext } from '../../test/testing/context.ts'

/*
 * A module's own locks (concurrency pass, 13 November 2026): `lockKey` serialises two transactions of one module on one
 * key, and its keys are the module's own, so it can't hold up SHADE's locks or another module's.
 */

/** A promise and the function that settles it. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

describe('lockKey', () => {
  let test: TestDatabase
  const base = (): ServiceContext => asTestContext({
    db: test.db,
    actor: { id: 'plugin', role: 'package', name: 'package:shop', plugin: 'shop' },
    via: 'admin',
    files: undefined as never,
    rebuild: { request: () => {}, flush: async () => {} },
    log,
    trace
  })
  const ctxOf = (plugin: string) => forModule(base(), plugin)

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  /**
   * Holds `key` for `plugin` in a transaction until the returned `release` is called, then runs `other` and says
   * whether it finished while the lock was still held.
   */
  async function whileHeld(plugin: string, key: string, other: () => Promise<unknown>): Promise<boolean> {
    const held = gate()
    const release = gate()
    const holding = inTransaction(ctxOf(plugin), async (tx) => {
      await lockKey(tx, key)
      held.open()
      await release.opened
    })
    await held.opened
    let done = false
    const running = other().then(() => {
      done = true
    })
    // Give the other transaction time to take its lock, were it free.
    await new Promise(resolve => setTimeout(resolve, 300))
    const finishedWhileHeld = done
    release.open()
    await Promise.all([holding, running])
    return finishedWhileHeld
  }

  it('makes a second transaction of the plugin on the same key wait until the first ends', async () => {
    expect(await whileHeld('shop', 'skus', () => inTransaction(ctxOf('shop'), tx => lockKey(tx, 'skus')))).toBe(false)
    // Another key of the module is not held up.
    expect(await whileHeld('shop', 'skus', () => inTransaction(ctxOf('shop'), tx => lockKey(tx, 'orders')))).toBe(true)
  })

  it('never reaches SHADE’s own locks or another plugin’s: a plugin can’t block a core key', async () => {
    // The module names core's keys: core takes them all the same.
    for (const key of ['plugins', 'provider:email', 'kv:shop', 'package:other:skus']) {
      expect(await whileHeld('shop', key, () => test.db.transaction(tx => advisoryLock(tx, key)))).toBe(true)
    }
    // Another module's key of the same name is its own.
    expect(await whileHeld('shop', 'skus', () => inTransaction(ctxOf('other'), tx => lockKey(tx, 'skus')))).toBe(true)
  })

  it('is refused outside a transaction, without a key, and for a context SHADE did not make for a plugin', async () => {
    await expect(lockKey(ctxOf('shop'), 'skus')).rejects.toThrow('lockKey needs a transaction')
    await expect(inTransaction(ctxOf('shop'), tx => lockKey(tx, ''))).rejects.toThrow('lockKey needs a key')
    // A context of core's own, or one made up that says it is the module's.
    await expect(test.db.transaction(tx => lockKey(withDb({ ...base(), plugin: 'shop' }, tx), 'skus'))).rejects.toThrow('lockKey needs the context SHADE gave the plugin’s code: not one made up')
  })
})
