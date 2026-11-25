import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { derivedKey, storedDerivedKey } from '../../../../features/providers/server/index.ts'
import { testContext } from '../../../testing/context.ts'

/* A key derived from the vault and kept sealed in one settings row, under each caller's purpose and messages. */

const TEXTS = { sealed: 'sealed with another secret', noVault: 'needs the vault' }
const SECRET = 'a-secret-of-at-least-thirty-two-characters'

describe('derivedKey', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('makes the key once, stores it sealed and gives the same key back', async () => {
    const ctx = testContext(test.db, { vault: createVault(SECRET, 'shade:plugin-settings') })
    expect(await storedDerivedKey(ctx, 'row-a', TEXTS)).toBeNull()
    const made = await derivedKey(ctx, 'row-a', 'shade:test-a', TEXTS)
    expect(made).toHaveLength(32)
    expect((await storedDerivedKey(ctx, 'row-a', TEXTS))?.equals(made)).toBe(true)
    expect((await derivedKey(ctx, 'row-a', 'shade:test-a', TEXTS)).equals(made)).toBe(true)
  })

  it('derives under the caller\'s purpose, one key per row', async () => {
    const ctx = testContext(test.db, { vault: createVault(SECRET, 'shade:plugin-settings') })
    const a = await derivedKey(ctx, 'row-a', 'shade:test-a', TEXTS)
    const b = await derivedKey(ctx, 'row-b', 'shade:test-b', TEXTS)
    expect(a.equals(b)).toBe(false)
  })

  it('says the caller\'s own text when there is no vault to make a key, and when the stored key cannot be opened', async () => {
    await expect(derivedKey(testContext(test.db), 'row-a', 'shade:test-a', TEXTS)).rejects.toThrow('needs the vault')
    await derivedKey(testContext(test.db, { vault: createVault(SECRET, 'shade:plugin-settings') }), 'row-a', 'shade:test-a', TEXTS)
    const other = testContext(test.db, { vault: createVault('another-secret-of-at-least-thirty-two-chars', 'shade:plugin-settings') })
    await expect(storedDerivedKey(other, 'row-a', TEXTS)).rejects.toThrow('sealed with another secret')
    await expect(derivedKey(other, 'row-a', 'shade:test-a', TEXTS)).rejects.toThrow('sealed with another secret')
  })
})
