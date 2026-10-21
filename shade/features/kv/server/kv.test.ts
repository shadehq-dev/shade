import { afterAll, beforeAll, describe, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing'

/*
 * kv for every plugin (decision 0010; decision 0003 point 4; plugin platform design §4.9, §8).
 * Scaffold (plugin platform, Phase 3): Postgres integration tests as `it.todo`; each case gets its rows on `test.db`.
 */

describe.skipIf(!TEST_DATABASE_URL)('pluginKv (decision 0010)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it.todo('counts atomically under concurrent increments')
  it.todo('keeps to its quota')
  it.todo('exports and erases a user\'s keys with the user account')
  it.todo('purges by the declared retention kind')
  it.todo('keeps one plugin from another\'s keys')
})
