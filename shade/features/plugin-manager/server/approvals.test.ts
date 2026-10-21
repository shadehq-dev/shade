import { afterAll, beforeAll, describe, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing'

/*
 * The approval flow (decision 0007 point 6; plugin platform design §2.3, §8).
 * Scaffold (plugin platform, Phase 3): Postgres integration tests as `it.todo`; each case gets its rows on `test.db`.
 */

describe.skipIf(!TEST_DATABASE_URL)('the approval flow (decision 0007)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it.todo('answers NOT_FOUND to every approval call while approvals are off')
  it.todo('approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone')
  it.todo('refuses an admin with neither two-factor nor a passkey, and tells them to set one up')
  it.todo('uses a ticket once, for one session and one package hash')
  it.todo('records the hash, the approver and the time, audits plugins.approve and raises the plugins alert')
  it.todo('keeps the approved version running until a new version is approved')
  it.todo('never lets a plugin\'s own actor approve, install or revoke (plugins.* is never grantable)')
  it.todo('leaves a revoked package out at the next start, with the reason')
})
