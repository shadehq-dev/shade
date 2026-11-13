import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing.ts'

/*
 * The client under drizzle (postgres.js 4, dependency upgrades U4): the server decides each parameter's type, and drizzle's
 * driver passes date and JSON values through as they are, so a Date or an object in a raw `sql` template must be
 * written as text by the client itself.
 */
describe.skipIf(!TEST_DATABASE_URL)('the database client', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it('writes a Date and an object in a raw sql template (dependency upgrades U4)', async () => {
    const at = new Date('2026-11-13T01:02:03.456Z')
    const [row] = await test.db.execute(sql`select ${at}::timestamptz = '2026-11-13T01:02:03.456Z'::timestamptz as same, date_trunc('day', ${at}::timestamptz at time zone 'UTC')::date::text as day, ${{ a: 1 }}::jsonb ->> 'a' as a`) as unknown as [{ same: boolean, day: string, a: string }]
    expect(row).toEqual({ same: true, day: '2026-11-13', a: '1' })
  })
})
