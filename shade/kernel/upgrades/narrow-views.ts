import { sql } from 'drizzle-orm'
import { pgView, text, uuid } from 'drizzle-orm/pg-core'
import type { DbOrTx } from '../db/client.ts'
import { scopeCheckSql } from '../data/scoped.ts'

/*
 * The narrow views (decision 0019 point 8.2): the module SDK's `ownedBy(column, { email })` and `ownedByOrganisation` read
 * an account's id by its address and an organisation's members inside the module's own statement. Every owner runs as
 * the one running role, so a column grant can't limit what a module reads of `accounts`, and a policy opening the table
 * would open whole rows. Instead the row-security step makes two views of only the columns those conditions use, owned
 * by the database's owner (who owns the tables, so the views see their rows past the tables' policies) and filtered on
 * the statement's owner: a module whose tables refer to accounts or organisations sees rows, every other owner none.
 * Modules get no policy on `accounts` or `organisation_members` themselves. A third shows the trash's collections and
 * entry ids (what the SDK's `trashedEntryIds` answers any module) to the modules with collections, for `notInTrash` in
 * a module's read of its own collection. `security_barrier` keeps a caller's own conditions from running before the
 * view's filter; only the view's owner may write through them.
 */

/** One narrow view: its name, the table it reads and the only columns it shows. */
export interface NarrowView {
  readonly view: string
  readonly from: string
  readonly columns: readonly string[]
}

export const ACCOUNT_ADDRESSES: NarrowView = { view: 'accounts_for_packages', from: 'accounts', columns: ['id', 'email'] }
export const ORGANISATION_MEMBERSHIPS: NarrowView = { view: 'organisation_members_for_packages', from: 'organisation_members', columns: ['organisation_id', 'account_id'] }
export const TRASHED_ENTRIES: NarrowView = { view: 'entry_trash_for_packages', from: 'entry_trash', columns: ['collection', 'entry_id'] }
export const NARROW_VIEWS: readonly NarrowView[] = [ACCOUNT_ADDRESSES, ORGANISATION_MEMBERSHIPS, TRASHED_ENTRIES]

/** One owner a narrow view shows rows to: `reader` (`package:<name>`) reads `view`. */
export interface ViewReader {
  readonly view: string
  readonly reader: string
}

/** The views as the SDK's conditions read them; made by the row-security step, never by a migration. */
export const accountsForModules = pgView(ACCOUNT_ADDRESSES.view, {
  id: uuid('id').notNull(),
  email: text('email').notNull()
}).existing()
export const organisationMembersForModules = pgView(ORGANISATION_MEMBERSHIPS.view, {
  organisationId: uuid('organisation_id').notNull(),
  accountId: uuid('account_id').notNull()
}).existing()
export const entryTrashForModules = pgView(TRASHED_ENTRIES.view, {
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull()
}).existing()

const ident = (name: string): string => `"${name.replaceAll('"', '""')}"`

/**
 * The statements that make `view` anew for `readers` (module owners, `package:<name>`), none matching no owner: the view
 * itself, then every privilege but select taken from every role the owner's default privileges gave one, so nobody
 * but its owner writes through it.
 */
export function narrowViewSql(view: NarrowView, readers: readonly string[]): string[] {
  for (const reader of readers) if (!reader.startsWith('package:')) throw new Error(`Narrow views: ${reader} is no plugin; only a plugin's statements read ${view.view}`)
  const name = `"public".${ident(view.view)}`
  const columns = view.columns.map(ident).join(', ')
  return [
    `drop view if exists ${name}`,
    `create view ${name} with (security_barrier = true) as select ${columns} from "public".${ident(view.from)} where ${scopeCheckSql([...new Set(readers)].sort())}`,
    `do $narrow$ declare grantee text; begin
      for grantee in select distinct g.grantee from information_schema.role_table_grants g
        where g.table_schema = 'public' and g.table_name = '${view.view}' and g.privilege_type <> 'SELECT' and g.grantee <> current_user
      loop execute format('revoke insert, update, delete, truncate, references, trigger on ${name} from %s', case when grantee = 'PUBLIC' then 'public' else quote_ident(grantee) end); end loop;
    end $narrow$`
  ]
}

/**
 * What is wrong with the narrow views in the database, one line each (the doctor's `row-security` check): a missing view, one without `security_barrier`,
 * one showing another column, or one a role besides its owner may write through. Empty when they are as made.
 */
const NARROW_VIEW_PROBLEMS_SQL = `
  select v.view as name,
    c.oid is null as missing,
    coalesce(not ('security_barrier=true' = any(coalesce(c.reloptions, '{}'))), false) as no_barrier,
    (select array_agg(a.attname::text order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns,
    (select array_agg(distinct g.grantee::text) from information_schema.role_table_grants g
      where g.table_schema = 'public' and g.table_name = v.view and g.privilege_type <> 'SELECT'
        and g.grantee::text <> pg_get_userbyid(c.relowner)) as writers
  from unnest(array[${NARROW_VIEWS.map(view => `'${view.view}'`).join(', ')}]) as v(view)
  left join pg_class c on c.relname = v.view and c.relkind = 'v' and c.relnamespace = 'public'::regnamespace
  order by v.view`

/** One row of `NARROW_VIEW_PROBLEMS_SQL`, turned into what is wrong with it. */
function narrowViewProblem(row: { name: string, missing: boolean, no_barrier: boolean, columns: string[] | null, writers: string[] | null }): string[] {
  const view = NARROW_VIEWS.find(known => known.view === row.name)!
  if (row.missing) return [`${row.name} is missing`]
  const problems: string[] = []
  if (row.no_barrier) problems.push(`${row.name} has no security_barrier`)
  if ((row.columns ?? []).join(',') !== view.columns.join(',')) problems.push(`${row.name} shows ${(row.columns ?? []).join(', ')} instead of ${view.columns.join(', ')}`)
  if (row.writers?.length) problems.push(`${row.name} can be written by ${row.writers.join(', ')}`)
  return problems
}

/** What is wrong with the narrow views in the database (`NARROW_VIEW_PROBLEMS_SQL`): empty when they are as the step made them. */
export async function narrowViewProblems(db: DbOrTx): Promise<string[]> {
  const rows = await db.execute<{ name: string, missing: boolean, no_barrier: boolean, columns: string[] | null, writers: string[] | null }>(sql.raw(NARROW_VIEW_PROBLEMS_SQL))
  return [...rows].flatMap(narrowViewProblem)
}
