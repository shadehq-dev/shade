import { createHash, randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'
import { createDb, type Database } from './client.ts'
import { runMigrations } from './migrate.ts'
import { DATABASE_ROLES, defaultPrivilegesSql } from './roles.ts'
import { NARROW_VIEWS, narrowViewSql } from '../upgrades/narrow-views.ts'
import { applyRowSecurity, registeredCoreTables, tablePolicySql } from '../upgrades/row-security.ts'

/**
 * Integration-test helper: a fresh, migrated Postgres database per call.
 *
 * `SHADE_TEST_DATABASE_URL` points at a server whose user may create databases. `pnpm test` sets it: the `postgres-test`
 * container of docker-compose.yml, started first, or the server in SHADE_TEST_DATABASE_URL (scripts/test-database.mjs).
 * Without it a test that asks for a database fails with {@link NO_TEST_DATABASE}, never skips: a run without a database
 * must not pass as green.
 *
 * Each database is named `shade_test_<random>`, so tests never see each other's rows; `drop()` removes it. Its `db`
 * runs as the running role, `shade_app`, as SHADE does (decision 0007 point 9): a role that owns nothing, made on the
 * server once with the backup role (`ensureTestRoles`). `owner` is the server's user, which owns the tables: for what
 * only the owner may do (migrations, a table a test makes, a restore).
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
  /** As the running role, `shade_app`. */
  db: Database
  /** As the server's user, the tables' owner. */
  owner: Database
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
 * The template's name: `prefix` and a hash of every migration file and the journal in `folder` and of the roles' default
 * privileges and core's row-level policies as written, so it follows the migrations: a changed or added migration, or a changed journal, makes another name, so a
 * new template.
 */
export function templateName(prefix = templatePrefix(SLOT), folder = migrationsFolder): string {
  // What the template is made with besides the migrations: a change here makes a new one too.
  const hash = createHash('sha256').update(defaultPrivilegesSql(DATABASE_ROLES)).update(registeredCoreTables().flatMap(table => tablePolicySql(table)).join(';'))
    .update(NARROW_VIEWS.flatMap(view => narrowViewSql(view, [])).join(';'))
  const files = [join('meta', '_journal.json'), ...readdirSync(folder).filter(file => file.endsWith('.sql')).sort()]
  for (const file of files) hash.update(file).update(readFileSync(join(folder, file)))
  return `${prefix}${hash.digest('hex').slice(0, 16)}`
}

const databaseUrl = (server: string, name: string) => {
  const url = new URL(server)
  url.pathname = `/${name}`
  return url.toString()
}

/** The running role's and the backup role's passwords on a test server: only ever on the tests' own server. */
const TEST_ROLE_PASSWORDS = { app: 'shade_app', backup: 'shade_backup' } as const

/** A test database's address as `role` (`app` or `backup`, made by `ensureTestRoles`) instead of the server's user. */
export function asTestRole(address: string, role: 'app' | 'backup'): string {
  const url = new URL(address)
  url.username = DATABASE_ROLES[role]
  url.password = TEST_ROLE_PASSWORDS[role]
  return url.toString()
}

/** The roles every server's tests made, by server. */
const roles = new Map<string, Promise<void>>()

/**
 * Makes the running and backup roles on `server` once (roles belong to the server, so every slot shares them); a role
 * another process made first is left as it is. The server's user stays the owner.
 */
export function ensureTestRoles(server: string): Promise<void> {
  let made = roles.get(server)
  if (!made) {
    made = makeTestRoles(server)
    roles.set(server, made)
    made.catch(() => roles.delete(server))
  }
  return made
}

async function makeTestRoles(server: string): Promise<void> {
  const admin = postgres(server, { max: 1, onnotice: () => {} })
  try {
    for (const role of ['app', 'backup'] as const) {
      const name = DATABASE_ROLES[role]
      const [exists] = await admin`select 1 from pg_roles where rolname = ${name}`
      if (exists) continue
      const options = role === 'app' ? 'NOBYPASSRLS' : 'BYPASSRLS'
      try {
        await admin.unsafe(`CREATE ROLE ${name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION ${options} PASSWORD '${TEST_ROLE_PASSWORDS[role]}'`)
        if (role === 'backup') await admin.unsafe(`ALTER ROLE ${name} SET default_transaction_read_only = on`)
      } catch (error) {
        // Another process made it between the read and the create.
        if ((error as { code?: string }).code !== '42710' && (error as { code?: string }).code !== '23505') throw error
      }
    }
  } finally {
    await admin.end()
  }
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
  await ensureTestRoles(server)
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
          // As in a deployment's init script: what the owner makes is the running role's and the backup role's.
          await db.$client.unsafe(defaultPrivilegesSql({ ...DATABASE_ROLES, owner: decodeURIComponent(new URL(server).username) }))
          await runMigrations(db, migrationsFolder)
          // As after a deployment's migrations: every table under row-level security, core's with their policies.
          await applyRowSecurity(db, registeredCoreTables())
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

/** Each test database's owner, by its running role's handle: for `ownerOfTestDatabase`. */
const owners = new WeakMap<Database, Database>()

/**
 * The owner's handle of the test database `db` runs on, or undefined for any other handle: so the module SDK's testing
 * `loadModules` migrates a module on `test.db` as the owner, as a module's tests have always called it.
 */
export function ownerOfTestDatabase(db: Database): Database | undefined {
  return owners.get(db)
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

  const db = createDb(asTestRole(databaseUrl(TEST_DATABASE_URL, name), 'app'), { max: 10 })
  const owner = createDb(databaseUrl(TEST_DATABASE_URL, name), { max: 2 })
  owners.set(db, owner)

  return {
    db,
    owner,
    drop: async () => {
      await Promise.all([db.$client.end(), owner.$client.end()])
      const cleanup = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} })
      try {
        await cleanup.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      } finally {
        await cleanup.end()
      }
    }
  }
}
