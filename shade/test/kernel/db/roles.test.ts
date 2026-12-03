import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../../kernel/db/migrate.ts'
import { assertRunningRole, DATABASE_ROLES, databaseRolesSql, defaultPrivilegesSql, runningRoleProblems } from '../../../kernel/db/roles.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { pluginMigrationsTable } from '../../../kernel/upgrades/migrations.ts'
import type { DbOrTx } from '../../../kernel/db/client.ts'

const PLUGIN = fileURLToPath(new URL('../../testing/fixtures/plugins/loader-test/migrations', import.meta.url))

/* The three database roles (decision 0007 point 9): the running role owns nothing, the start refuses one that would skip row-level security. */
describe('the database roles', () => {
  let test: TestDatabase
  /** Roles a test made, dropped after it: roles belong to the server, not the test's database. */
  let made: string[]
  beforeEach(async () => {
    test = await createTestDatabase()
    made = []
  })
  afterEach(async () => {
    for (const role of made) {
      await test.owner.execute(sql.raw(`drop owned by ${role} cascade`))
      await test.owner.execute(sql.raw(`drop role ${role}`))
    }
    await test.drop()
  })

  /** A role of its own, without a login (the test switches to it with `SET ROLE`). */
  async function role(options: string): Promise<string> {
    const name = `shade_test_role_${randomBytes(4).toString('hex')}`
    await test.owner.execute(sql.raw(`create role ${name} nologin ${options}`))
    made.push(name)
    return name
  }

  /** `run` as `name`, in a transaction the owner opened. */
  async function as<T>(name: string, run: (tx: DbOrTx) => Promise<T>): Promise<T> {
    return test.owner.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local role ${name}`))
      return run(tx)
    })
  }

  it('accepts the running role the tests run as', async () => {
    expect(await runningRoleProblems(test.db)).toEqual([])
    await expect(assertRunningRole(test.db)).resolves.toBeUndefined()
  })

  it('refuses a superuser, which also owns the tables here', async () => {
    const problems = await runningRoleProblems(test.owner)
    expect(problems[0]).toMatch(/is a superuser$/)
    expect(problems.at(-1)).toMatch(/owns \d+ tables \(\w+\.\w+, \w+\.\w+, \w+\.\w+, …\)$/)
    await expect(assertRunningRole(test.owner)).rejects.toThrow(/may not run SHADE: .*superuser.*DATABASE_OWNER_URL/)
  })

  it('refuses a role that bypasses row-level security', async () => {
    const bypassing = await role('bypassrls')
    expect(await as(bypassing, tx => runningRoleProblems(tx))).toEqual([`"${bypassing}" bypasses row-level security (BYPASSRLS)`])
    await expect(as(bypassing, tx => assertRunningRole(tx))).rejects.toThrow(/BYPASSRLS/)
  })

  it('refuses a role that owns a table', async () => {
    const owning = await role('')
    await test.owner.execute(sql.raw(`create table owned_here (id int); alter table owned_here owner to ${owning}`))
    expect(await as(owning, tx => runningRoleProblems(tx))).toEqual([`"${owning}" owns a table (public.owned_here)`])
  })

  it('gives the running role a new migration\'s tables and sequences, and the backup role read only', async () => {
    // A plugin's first migration, as the owner: its table did not exist when the default privileges were set.
    await runMigrations(test.owner, PLUGIN, { migrationsTable: pluginMigrationsTable('loader-test') })
    await test.db.execute(sql`insert into loader_test_items (name) values ('one')`)
    await test.db.execute(sql`update loader_test_items set id = id`)
    expect(await test.db.execute(sql`select count(*)::int as count from loader_test_items`)).toEqual([{ count: 1 }])
    // The migration history: read, for the containers that wait for the migrations.
    expect(await test.db.execute(sql`select count(*)::int as count from drizzle.${sql.identifier(pluginMigrationsTable('loader-test'))}`)).toEqual([{ count: 1 }])
    await test.db.execute(sql`delete from loader_test_items`)
    // Never the schema: the running role makes no table and changes none.
    await expect(test.db.execute(sql`create table not_mine (id int)`)).rejects.toThrow()
    await expect(test.db.execute(sql`alter table loader_test_items add column extra int`)).rejects.toThrow()
    await expect(test.db.execute(sql`truncate loader_test_items`)).rejects.toThrow()
    // The backup role reads it, and writes nothing.
    expect(await as(DATABASE_ROLES.backup, tx => tx.execute(sql`select count(*)::int as count from loader_test_items`))).toEqual([{ count: 0 }])
    await expect(as(DATABASE_ROLES.backup, tx => tx.execute(sql`insert into loader_test_items (name) values ('one')`))).rejects.toThrow()
  })

  it('writes the roles and the default privileges for a deployment, quoting the names', () => {
    const text = databaseRolesSql({ owner: 'shade-example', app: 'shade-example-app', backup: 'shade-example-backup' })
    expect(text).toContain('CREATE ROLE "shade-example-app" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :\'app_password\';')
    expect(text).toContain('CREATE ROLE "shade-example-backup" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD :\'backup_password\';')
    expect(text).toContain('CREATE DATABASE "shade-example" OWNER "shade-example";\n\\connect "shade-example"\n')
    expect(text.endsWith(defaultPrivilegesSql({ owner: 'shade-example', app: 'shade-example-app', backup: 'shade-example-backup' }))).toBe(true)
  })
})
