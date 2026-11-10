import { createHash, randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'
import { createDb, type Database } from './client.ts'
import { runMigrations } from './migrate.ts'

/**
 * Integration-test helper: a fresh, migrated Postgres database per call.
 *
 * Tests are skipped unless `SHADE_TEST_DATABASE_URL` points at a server whose user may create databases. `pnpm test`
 * sets it: the `postgres-test` container of docker-compose.yml, started first, or the server in SHADE_TEST_DATABASE_URL
 * (scripts/test-database.mjs).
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
 *
 * Fast enough to make one per test: the migrations run once, into a template database named after them
 * (`shade_test_template_<hash>`), and every test database is a copy of it (Postgres copies files, about ten times
 * faster than migrating). Changing a migration makes a new template; older templates are dropped.
 */
export const TEST_DATABASE_URL = process.env.SHADE_TEST_DATABASE_URL

export interface TestDatabase {
  db: Database
  /** Closes the pool and drops the database. */
  drop: () => Promise<void>
}

const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url))
// Per test slot (SHADE_TEST_SLOT, set by vitest.config.ts from scripts/test-slot.mjs): a checkout replaces only its own
// old templates, never one another checkout is copying from.
const SLOT = Number(process.env.SHADE_TEST_SLOT || 0)
const TEMPLATE_PREFIX = `shade_test_template_${SLOT ? `s${SLOT}_` : ''}`
const OWN_TEMPLATE = new RegExp(`^${TEMPLATE_PREFIX}[0-9a-f]{16}$`)
/** Serialises template creation across test processes (any constant both sides agree on). */
const TEMPLATE_LOCK = 48_210_731

/** The template's name: a hash of every migration file and the journal, so it follows the migrations. */
function templateName(): string {
  const hash = createHash('sha256')
  const files = [join('meta', '_journal.json'), ...readdirSync(migrationsFolder).filter(file => file.endsWith('.sql')).sort()]
  for (const file of files) hash.update(file).update(readFileSync(join(migrationsFolder, file)))
  return `${TEMPLATE_PREFIX}${hash.digest('hex').slice(0, 16)}`
}

const databaseUrl = (name: string) => {
  const url = new URL(TEST_DATABASE_URL!)
  url.pathname = `/${name}`
  return url.toString()
}

let template: Promise<string> | undefined

/** The migrated template, made once per server and migrations (other processes wait on the lock), then reused. */
function migratedTemplate(): Promise<string> {
  template ??= (async () => {
    const name = templateName()
    const admin = postgres(TEST_DATABASE_URL!, { max: 1, onnotice: () => {} })
    try {
      await admin`select pg_advisory_lock(${TEMPLATE_LOCK})`
      try {
        const [exists] = await admin`select 1 from pg_database where datname = ${name}`
        if (!exists) {
          for (const old of await admin`select datname from pg_database where datname like ${`${TEMPLATE_PREFIX}%`}`) {
            if (!OWN_TEMPLATE.test(old.datname as string)) continue
            await admin.unsafe(`DROP DATABASE IF EXISTS ${old.datname as string} WITH (FORCE)`)
          }
          // Migrated under another name first, so no copy is ever made of a half-migrated template.
          const building = `${name}_building`
          await admin.unsafe(`DROP DATABASE IF EXISTS ${building} WITH (FORCE)`)
          await admin.unsafe(`CREATE DATABASE ${building}`)
          const db = createDb(databaseUrl(building), { max: 1 })
          try {
            await runMigrations(db, migrationsFolder)
          } finally {
            await db.$client.end()
          }
          await admin.unsafe(`ALTER DATABASE ${building} RENAME TO ${name}`)
        }
      } finally {
        await admin`select pg_advisory_unlock(${TEMPLATE_LOCK})`
      }
      return name
    } finally {
      await admin.end()
    }
  })()
  return template
}

export async function createTestDatabase(): Promise<TestDatabase> {
  if (!TEST_DATABASE_URL) throw new Error('SHADE_TEST_DATABASE_URL is not set')
  const source = await migratedTemplate()
  const name = `shade_test_${randomBytes(6).toString('hex')}`
  const admin = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} })
  try {
    await admin.unsafe(`CREATE DATABASE ${name} TEMPLATE ${source}`)
  } finally {
    await admin.end()
  }

  const db = createDb(databaseUrl(name), { max: 10 })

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
