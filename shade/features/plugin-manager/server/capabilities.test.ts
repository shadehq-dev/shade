import { afterAll, beforeAll, describe, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing'

/*
 * Capability states and refusals at run time (decision 0008; plugin platform design §3.5, §8).
 * Scaffold (plugin platform, Phase 3): Postgres integration tests as `it.todo`; each case gets its rows on `test.db`.
 */

describe.skipIf(!TEST_DATABASE_URL)('capability states (decision 0008)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it.todo('refuses what a skipped capability gives, with the reason, counted for the plugin')
  it.todo('switches an optional capability on without asking again when nothing widens')
  it.todo('installs readme-cards untrusted with its process capability skipped, and its routes working')
})
