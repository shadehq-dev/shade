import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'
import { createDb, type Database } from './client'
import { runMigrations } from './migrate'

/**
 * Integration-test helper: a fresh, migrated Postgres database per call.
 *
 * Tests are skipped unless `SHADE_TEST_DATABASE_URL` points at a server whose user may create databases,
 * e.g. the docker-compose one:
 *
 *   SHADE_TEST_DATABASE_URL=postgres://shade:shade@localhost:5432/shade pnpm test
 *
 * Each database is named `shade_test_<random>`, so tests never see each other's rows; `drop()` removes it.
 *
 * ```ts
 * describe.skipIf(!TEST_DATABASE_URL)('users', () => {
 *   let test: TestDatabase
 *   beforeEach(async () => { test = await createTestDatabase() })
 *   afterEach(() => test.drop())
 * })
 * ```
 */
export const TEST_DATABASE_URL = process.env.SHADE_TEST_DATABASE_URL

export interface TestDatabase {
  db: Database
  /** Closes the pool and drops the database. */
  drop: () => Promise<void>
}

const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url))

export async function createTestDatabase(): Promise<TestDatabase> {
  if (!TEST_DATABASE_URL) throw new Error('SHADE_TEST_DATABASE_URL is not set')
  const name = `shade_test_${randomBytes(6).toString('hex')}`
  const admin = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} })
  try {
    await admin.unsafe(`CREATE DATABASE ${name}`)
  } finally {
    await admin.end()
  }

  const url = new URL(TEST_DATABASE_URL)
  url.pathname = `/${name}`
  const db = createDb(url.toString(), { max: 10 })
  await runMigrations(db, migrationsFolder)

  return {
    db,
    drop: async () => {
      await db.$client.end()
      const cleanup = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} })
      try {
        await cleanup.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      } finally {
        await cleanup.end()
      }
    }
  }
}
