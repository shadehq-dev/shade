import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { configuredTestDatabaseUrl, ensureTestDatabase, TEST_CONTAINER_URL, testDatabaseUrl } from '../../scripts/test-database.mjs'

/** A checkout with this .env, or none. */
function checkout(env?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'shade-test-database-'))
  if (env !== undefined) writeFileSync(join(dir, '.env'), env)
  return dir
}

describe('the test database server (scripts/test-database.mjs)', () => {
  it('is SHADE_TEST_DATABASE_URL from the environment, before the checkout\'s .env', () => {
    const dir = checkout('SHADE_TEST_DATABASE_URL=postgres://from-file/shade\n')
    expect(configuredTestDatabaseUrl({ SHADE_TEST_DATABASE_URL: 'postgres://from-env/shade' }, dir)).toBe('postgres://from-env/shade')
    expect(testDatabaseUrl({ SHADE_TEST_DATABASE_URL: 'postgres://from-env/shade' }, dir)).toBe('postgres://from-env/shade')
  })

  it('else SHADE_TEST_DATABASE_URL from the checkout\'s .env', () => {
    const dir = checkout('APP_SECRET=x\nSHADE_TEST_DATABASE_URL=postgres://from-file/shade\n')
    expect(configuredTestDatabaseUrl({}, dir)).toBe('postgres://from-file/shade')
    // An empty value in the environment counts as not set.
    expect(testDatabaseUrl({ SHADE_TEST_DATABASE_URL: '' }, dir)).toBe('postgres://from-file/shade')
  })

  it('else the test container: without a .env, or with an empty value in it', () => {
    for (const dir of [checkout(), checkout('SHADE_TEST_DATABASE_URL=\n')]) {
      expect(configuredTestDatabaseUrl({}, dir)).toBeUndefined()
      expect(testDatabaseUrl({}, dir)).toBe(TEST_CONTAINER_URL)
    }
    expect(TEST_CONTAINER_URL).toBe('postgres://shade:shade@localhost:5433/shade')
  })

  it('starts no container when a server is configured', () => {
    // It returns at once: no `docker compose up` (which would fail or start postgres-test here).
    expect(ensureTestDatabase({ SHADE_TEST_DATABASE_URL: 'postgres://elsewhere/shade' }, checkout())).toBeUndefined()
  })
})
