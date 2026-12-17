import { count } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { tableRowsByKeyset } from '../../../kernel/db/keyset.ts'
import { accounts } from '../../../modules/accounts/accounts/server/accounts.sql.ts'

/*
 * Reading a table a page at a time by `ctid` keyset (RS5d): every row exactly once, in the order Postgres keeps the
 * rows, with one page held at a time — the instance's export and the module manager's backup read tables of any size
 * this way, never whole into memory. The cursor is a `tid`: `ORDER BY ctid` alone sorts as text ("(10,1)" before
 * "(9,69)"), which reads rows twice and skips some; `ctid::tid` orders by page and offset.
 */
describe('tableRowsByKeyset', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it('reads every row exactly once, page after page, over the page size', async () => {
    await test.owner.delete(accounts)
    const made = await test.owner.insert(accounts).values(Array.from({ length: 1237 }, (_, index) => ({ email: `account-${index}@example.org`, name: `Account ${index}` }))).returning({ id: accounts.id })
    const [row] = await test.owner.select({ n: count() }).from(accounts)

    const seen: string[] = []
    for await (const row of tableRowsByKeyset(test.owner, accounts)) seen.push(String(row.id))
    expect(seen).toHaveLength(row!.n)
    expect(new Set(seen).size).toBe(row!.n)
    expect([...seen].sort()).toEqual(made.map(({ id }) => id).sort())
  })

  it('reads nothing of an empty table', async () => {
    await test.owner.delete(accounts)
    const seen: unknown[] = []
    for await (const row of tableRowsByKeyset(test.owner, accounts)) seen.push(row)
    expect(seen).toEqual([])
  })
})
