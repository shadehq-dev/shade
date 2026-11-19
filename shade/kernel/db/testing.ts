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
 * `SHADE_TEST_DATABASE_URL` points at a server whose user may create databases. `pnpm test` sets it: the `postgres-test`
 * container of docker-compose.yml, started first, or the server in SHADE_TEST_DATABASE_URL (scripts/test-database.mjs).
 * Without it a test that asks for a database fails with {@link NO_TEST_DATABASE}, never skips: a run without a database
 * must not pass as green.
 *
 * Each database is named `shade_test_<random>`, so tests never see each other's rows; `drop()` removes it.
 *
 * ```ts
 * describe('accounts', () => {
 *   let test: TestDatabase
 *   beforeEach(async () => { test = await createTestDatabase() })
 *   afterEach(() => test.drop())
 * })
 * ```
 *
 * Fast enough to make one per test: the migrations run once, into a template database named after them
 * (`shade_test_template_<hash>`), and every test database is a copy of it (Postgres copies files, about ten times
 * faster than migrating). Changing a migration makes a new template; older templates are dropped. The browser tests'
 * servers start from a copy of the same template (`copyOfTemplate`).
 */
export const TEST_DATABASE_URL = process.env.SHADE_TEST_DATABASE_URL

/** Why a test that needs Postgres fails when no server is set. */
const NO_TEST_DATABASE = 'SHADE_TEST_DATABASE_URL is not set, so this test has no Postgres server. Run it through `pnpm test` (it starts the postgres-test container; Docker must be running) or set SHADE_TEST_DATABASE_URL to a server whose user may create databases.'

export interface TestDatabase {
  db: Database
  /** Closes the pool and drops the database. */
  drop: () => Promise<void>
}

const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url))
// Per test slot (SHADE_TEST_SLOT, set by vitest.config.ts from scripts/test-slot.mjs): a checkout replaces only its own
// old templates, never one another checkout is copying from.
const SLOT = Number(process.env.SHADE_TEST_SLOT || 0)
/** Serialises template creation across test processes (any constant both sides agree on). */
const TEMPLATE_LOCK = 48_210_731

/** What a slot's templates are called before their hash: `shade_test_template_` in slot 0, `shade_test_template_s3_` in 3. */
export const templatePrefix = (slot: number): string => `shade_test_template_${slot ? `s${slot}_` : ''}`

/**
 * The template's name: `prefix` and a hash of every migration file and the journal in `folder`, so it follows the
 * migrations: a changed or added migration, or a changed journal, makes another name, so a new template.
 */
export function templateName(prefix = templatePrefix(SLOT), folder = migrationsFolder): string {
  const hash = createHash('sha256')
  const files = [join('meta', '_journal.json'), ...readdirSync(folder).filter(file => file.endsWith('.sql')).sort()]
  for (const file of files) hash.update(file).update(readFileSync(join(folder, file)))
  return `${prefix}${hash.digest('hex').slice(0, 16)}`
}

const databaseUrl = (server: string, name: string) => {
  const url = new URL(server)
  url.pathname = `/${name}`
  return url.toString()
}

/** The templates this process made or found, by server and name. */
const templates = new Map<string, Promise<string>>()

/**
 * The migrated template on `server`, made once per server and migrations (other processes wait on the lock), then
 * reused; returns its name. A slot's unit tests and browser tests' servers share it.
 */
function migratedTemplate(server: string, prefix: string): Promise<string> {
  const name = templateName(prefix)
  const key = `${server} ${name}`
  let template = templates.get(key)
  if (!template) {
    template = makeTemplate(server, name, prefix)
    templates.set(key, template)
  }
  return template
}

async function makeTemplate(server: string, name: string, prefix: string): Promise<string> {
  const own = new RegExp(`^${prefix}[0-9a-f]{16}$`)
  const admin = postgres(server, { max: 1, onnotice: () => {} })
  try {
    await admin`select pg_advisory_lock(${TEMPLATE_LOCK})`
    try {
      const [exists] = await admin`select 1 from pg_database where datname = ${name}`
      if (!exists) {
        for (const old of await admin`select datname from pg_database where datname like ${`${prefix}%`}`) {
          if (!own.test(old.datname as string)) continue
          await admin.unsafe(`DROP DATABASE IF EXISTS ${old.datname as string} WITH (FORCE)`)
        }
        // Migrated under another name first, so no copy is ever made of a half-migrated template.
        const building = `${name}_building`
        await admin.unsafe(`DROP DATABASE IF EXISTS ${building} WITH (FORCE)`)
        await admin.unsafe(`CREATE DATABASE ${building}`)
        const db = createDb(databaseUrl(server, building), { max: 1 })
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
}

/**
 * Database `name` on `server` as a fresh copy of slot `slot`'s migrated template (made first when needed), replacing a
 * database of that name; returns its address. The browser tests' servers start from it instead of migrating
 * (e2e/server.ts, e2e/site-server.ts), so only the first server after a change of the migrations migrates.
 */
export async function copyOfTemplate(server: string, name: string, slot: number): Promise<string> {
  const source = await migratedTemplate(server, templatePrefix(slot))
  const admin = postgres(server, { max: 1, onnotice: () => {} })
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    await admin.unsafe(`CREATE DATABASE "${name}" TEMPLATE ${source}`)
  } finally {
    await admin.end()
  }
  return databaseUrl(server, name)
}

export async function createTestDatabase(): Promise<TestDatabase> {
  if (!TEST_DATABASE_URL) throw new Error(NO_TEST_DATABASE)
  const source = await migratedTemplate(TEST_DATABASE_URL, templatePrefix(SLOT))
  const name = `shade_test_${randomBytes(6).toString('hex')}`
  const admin = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} })
  try {
    await admin.unsafe(`CREATE DATABASE ${name} TEMPLATE ${source}`)
  } finally {
    await admin.end()
  }

  const db = createDb(databaseUrl(TEST_DATABASE_URL, name), { max: 10 })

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
