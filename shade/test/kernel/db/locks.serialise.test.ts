import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { advisoryLock } from '../../../kernel/db/locks.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing.ts'

/** A promise and the function that settles it. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

describe.skipIf(!TEST_DATABASE_URL)('advisoryLock (review foundation 4)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('makes a second transaction on the same key wait until the first one ends, and lets another key through', async () => {
    const order: string[] = []
    const held = gate()
    const release = gate()
    const first = test.db.transaction(async (tx) => {
      await advisoryLock(tx, 'quota:shop')
      order.push('first locked')
      held.open()
      await release.opened
      order.push('first done')
    })
    await held.opened
    const second = test.db.transaction(async (tx) => {
      await advisoryLock(tx, 'quota:shop')
      order.push('second locked')
    })
    // Another key is not held up by the first transaction.
    await test.db.transaction(async (tx) => {
      await advisoryLock(tx, 'quota:blog')
      order.push('other key locked')
    })
    // Give the second transaction time to take the lock, were it free.
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(order).toEqual(['first locked', 'other key locked'])
    release.open()
    await Promise.all([first, second])
    expect(order).toEqual(['first locked', 'other key locked', 'first done', 'second locked'])
  })

  it('lets the lock go when the transaction fails, too', async () => {
    await expect(test.db.transaction(async (tx) => {
      await advisoryLock(tx, 'switch')
      throw new Error('rolled back')
    })).rejects.toThrow('rolled back')
    // Were it still held, this would wait forever (and the test time out).
    await test.db.transaction(tx => advisoryLock(tx, 'switch'))
  })
})
