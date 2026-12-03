import { sql } from 'drizzle-orm'
import type { DbOrTx } from './client.ts'

/*
 * The instance's three database roles (decision 0007 point 9): the owner owns the database and every table and alone
 * changes the schema (migrations, plugins' migrations, the restore); the running role runs every request, job and
 * console command and owns nothing, so row-level security applies to it; the backup role reads everything, bypassing
 * row-level security, and writes nothing (`pg_dump` and the backup's snapshot). Every setup makes them the same way:
 * the deployment templates' init scripts and the flake run `databaseRolesSql`, the tests' servers
 * `defaultPrivilegesSql`, and scripts/deploy-template.test.ts holds the templates' copies to it.
 */

/** The three roles' names. */
export interface DatabaseRoles {
  owner: string
  app: string
  backup: string
}

/** The deployment templates' names: `shade` the owner, as before the running role was split from it. */
export const DATABASE_ROLES: DatabaseRoles = { owner: 'shade', app: 'shade_app', backup: 'shade_backup' }

/** A role's or a database's name as SQL: as it is when it needs no quotes (`shade_app`), else quoted (the flake's `shade-example`). */
const ident = (name: string): string => /^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`

/**
 * What the owner grants by default (`ALTER DEFAULT PRIVILEGES`), so every table, sequence and schema it creates later,
 * a new migration's or a plugin's, is the running role's to read and write and the backup role's to read, without a
 * grant of its own. Not tied to a schema: the restore drops and makes `public` again, and drizzle's history schema is
 * made by the first migration. Run in the instance's database by its owner or a superuser.
 */
export function defaultPrivilegesSql(roles: DatabaseRoles): string {
  const owner = ident(roles.owner)
  const app = ident(roles.app)
  const backup = ident(roles.backup)
  return [
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${owner} GRANT USAGE ON SCHEMAS TO ${app}, ${backup};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${owner} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${app};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${owner} GRANT USAGE, SELECT ON SEQUENCES TO ${app};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${owner} GRANT SELECT ON TABLES TO ${backup};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${owner} GRANT SELECT ON SEQUENCES TO ${backup};`
  ].join('\n')
}

/**
 * The roles, the database and its default privileges, as psql runs them once as the server's superuser on a new
 * server, connected to any database: `-v owner_password=… -v app_password=… -v backup_password=…`. The running role
 * may not create databases or roles, bypass row-level security or replicate; the backup role bypasses row-level
 * security (`pg_dump` refuses a table under it otherwise) and every transaction it opens is read-only.
 */
export function databaseRolesSql(roles: DatabaseRoles, database = roles.owner): string {
  const owner = ident(roles.owner)
  const app = ident(roles.app)
  const backup = ident(roles.backup)
  return [
    `CREATE ROLE ${owner} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'owner_password';`,
    `CREATE ROLE ${app} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';`,
    `CREATE ROLE ${backup} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD :'backup_password';`,
    `ALTER ROLE ${backup} SET default_transaction_read_only = on;`,
    `CREATE DATABASE ${ident(database)} OWNER ${owner};`,
    `\\connect ${ident(database)}`,
    defaultPrivilegesSql(roles)
  ].join('\n')
}

/**
 * Why the role `db` runs as may not run SHADE (decision 0007 point 9): a superuser, a role with `BYPASSRLS`, the owner
 * of a table, and a role that may act as one of these (a member of the role, `GRANT shade TO shade_app`) skips
 * row-level security or may change what it guards, so the start refuses it. So does the owner of a schema or of the
 * database, or a member of their owner: it could make or replace the tables. Empty when it may. Reads `current_user`,
 * so a `SET ROLE` counts.
 */
export async function runningRoleProblems(db: DbOrTx): Promise<string[]> {
  const [role] = await db.execute<{ name: string, superuser: boolean, bypassrls: boolean, through: string[] | null, owned: string[] | null, schemas: string[] | null, database: string | null }>(sql`
    select r.rolname as name, r.rolsuper as superuser, r.rolbypassrls as bypassrls,
      (select array_agg(o.rolname order by o.rolname) from pg_roles o
        where o.oid <> r.oid and (o.rolsuper or o.rolbypassrls) and pg_has_role(r.oid, o.oid, 'MEMBER')) as through,
      (select array_agg(n.nspname || '.' || c.relname order by n.nspname, c.relname)
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where pg_has_role(r.oid, c.relowner, 'MEMBER') and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
          and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_toast%') as owned,
      (select array_agg(n.nspname order by n.nspname) from pg_namespace n
        where pg_has_role(r.oid, n.nspowner, 'MEMBER')
          and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_toast%' and n.nspname not like 'pg\\_temp%') as schemas,
      (select d.datname from pg_database d
        where d.datname = current_database() and pg_has_role(r.oid, d.datdba, 'MEMBER')) as database
    from pg_roles r where r.rolname = current_user`)
  if (!role) return ['The database role this process runs as was not found']
  const problems: string[] = []
  const list = (names: string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? ', …' : '')
  if (role.superuser) problems.push(`"${role.name}" is a superuser`)
  if (role.bypassrls) problems.push(`"${role.name}" bypasses row-level security (BYPASSRLS)`)
  if (role.through?.length) problems.push(`"${role.name}" is a member of ${role.through.map(name => `"${name}"`).join(', ')}, a superuser or a role that bypasses row-level security`)
  if (role.owned?.length) problems.push(`"${role.name}" owns ${role.owned.length === 1 ? 'a table' : `${role.owned.length} tables`}, or is a member of their owner (${list(role.owned)})`)
  if (role.schemas?.length) problems.push(`"${role.name}" owns ${role.schemas.length === 1 ? 'a schema' : `${role.schemas.length} schemas`}, or is a member of their owner (${list(role.schemas)})`)
  if (role.database) problems.push(`"${role.name}" owns the database "${role.database}", or is a member of its owner`)
  return problems
}

/** Throws when `runningRoleProblems` finds any, with what to change. */
export async function assertRunningRole(db: DbOrTx): Promise<void> {
  const problems = await runningRoleProblems(db)
  if (!problems.length) return
  throw new Error(
    `DATABASE_URL connects as a role that may not run SHADE: ${problems.join('; ')}. `
    + 'It must be a role that owns nothing, is no superuser and has no BYPASSRLS (shade_app in the deployment templates); '
    + 'the owner goes in DATABASE_OWNER_URL, the backup role in DATABASE_BACKUP_URL. On a database made before the three roles, '
    + 'set up a fresh one (docs: Self-hosting, "The database\'s roles").'
  )
}
