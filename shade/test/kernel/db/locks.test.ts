import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { advisoryLock } from '../../../kernel/db/locks.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing.ts'

describe.skipIf(!TEST_DATABASE_URL)('advisoryLock', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('is refused on a handle that is not a transaction, where it would be released at once', async () => {
    await expect(advisoryLock(test.db, 'probe')).rejects.toThrow('advisoryLock needs a transaction')
  })

  it('holds the lock until the transaction ends', async () => {
    await test.db.transaction(async (tx) => {
      await advisoryLock(tx, 'probe')
      // Another session can't take it while this transaction is open.
      const [row] = await test.db.$client<{ taken: boolean }[]>`select pg_try_advisory_lock(hashtext('shade:probe')) as taken`
      expect(row?.taken).toBe(false)
    })
  })
})
