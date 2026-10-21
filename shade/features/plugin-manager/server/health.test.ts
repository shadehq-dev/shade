import { afterAll, beforeAll, describe, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing'

/*
 * Each plugin's health (decision 0010 point 23; plugin platform design §4.9, §8).
 * Scaffold (plugin platform, Phase 3): Postgres integration tests as `it.todo`; each case gets its rows on `test.db`.
 */

describe.skipIf(!TEST_DATABASE_URL)('plugin health (decision 0010)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it.todo('builds a plugin\'s health from its processes, schedules, dead letters, route and sandbox errors and failed webhooks, for trusted and untrusted plugins alike')
  it.todo('counts a health check that gives no answer within its time limit as unhealthy')
  it.todo('shows the plugin\'s own check beside what SHADE measured')
})
