import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asPlugin, inTransaction, pluginOfContext, withDb, type ServiceContext } from './context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db/testing'
import { noopHooks } from './hooks'

describe.skipIf(!TEST_DATABASE_URL)('a context on a transaction', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
    await test.db.execute(sql`create table notes (text text not null)`)
  })
  afterEach(async () => {
    await test.drop()
  })

  /** A plugin's context with a lazy part, as core makes them: reading `files` counts. */
  const plugin = () => {
    let opened = 0
    const base = { db: test.db, actor: null, via: 'test', hooks: noopHooks } as unknown as ServiceContext
    Object.defineProperty(base, 'files', {
      get: () => {
        opened++
        return {}
      },
      enumerable: true
    })
    return { ctx: asPlugin(base, 'shop'), opened: () => opened }
  }
  const notes = async () => (await test.db.execute<{ text: string }>(sql`select text from notes`)).map(row => row.text)

  it('keeps the plugin, and leaves the lazy parts lazy', async () => {
    const { ctx, opened } = plugin()
    await inTransaction(ctx, async (txCtx) => {
      expect(pluginOfContext(txCtx)).toBe('shop')
      expect(txCtx.db).not.toBe(test.db)
      expect(opened()).toBe(0)
    })
    expect(pluginOfContext(withDb(ctx, test.db))).toBe('shop')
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
})
