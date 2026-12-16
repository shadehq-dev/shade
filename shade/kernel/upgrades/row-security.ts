import { createHash } from 'node:crypto'
import { eq, getTableName, sql } from 'drizzle-orm'
import type { Database, DbOrTx } from '../db/client.ts'
import { advisoryLock } from '../db/locks.ts'
import type { RowVerb } from '../feature.ts'
import { KERNEL_OWNER, scopeCheckSql } from '../data/scoped.ts'
import { moduleSwitches } from '../modules/module-switches.sql.ts'
import { idempotencyKeys } from '../protection/protection.sql.ts'
import { providerSettings } from '../providers/providers.sql.ts'
import { queueOutbox } from '../queue/queue.sql.ts'
import { dataMigrationsTable } from './data-migrations.sql.ts'
import { NARROW_VIEWS, narrowViewSql, type ViewReader } from './narrow-views.ts'
import { upgradeHistory } from './history.sql.ts'
import { rowSecurityApplied } from './row-security.sql.ts'
import { events } from '../events/events.sql.ts'
import { references } from '../references/references.sql.ts'
<<<<<<< HEAD
import { personalDataIndex } from '../personal-data/personal-data.sql.ts'
=======
import { counters } from '../counters/counters.sql.ts'
>>>>>>> e3eef1e68 (RS5h: counters kept on write)

/*
 * Row-level security (decision 0019 point 8.2): every table of the schema is its owner's alone, and Postgres refuses a
 * statement run as anyone else. The owner of a table is the module whose part declares it (`kernel` for the kernel's
 * own, `package:<name>` for a module's); a part opens a table to another owner only by declaring it (`policies` in its
 * `feature.ts`, the kernel for modules' tables). The step below is run by the database's owner after core's and
 * modules' migrations, regenerated every time from the declarations and never written into a migration, so the
 * history carries no policy. A table it does not know gets row-level security and no policy: nothing for the running
 * role. The running role is checked at every start (`assertRunningRole`, `db/roles.ts`) and so is this step's work
 * (`assertRowSecurity`).
 */

export const ROW_VERBS: readonly RowVerb[] = ['select', 'insert', 'update', 'delete']

/** A table opened to an owner besides its own, with its reason. */
export interface RowOpening {
  readonly to: string
  readonly verbs: readonly RowVerb[]
  readonly why: string
}

/** A table under row-level security: its name in the database, its owner and whom else it is opened to. */
export interface RowTable {
  readonly table: string
  readonly owner: string
  readonly opened: readonly RowOpening[]
  /** Open to every owner, for this reason (`unguarded` in a part's `feature.ts`): its owner's services guard it. */
  readonly unguarded?: string
}

/** The kernel's own tables: written and read as the kernel only (its functions rescope to it). */
<<<<<<< HEAD
export const KERNEL_TABLES: readonly RowTable[] = [moduleSwitches, idempotencyKeys, providerSettings, queueOutbox, dataMigrationsTable, upgradeHistory, rowSecurityApplied, events, references, personalDataIndex]
=======
export const KERNEL_TABLES: readonly RowTable[] = [moduleSwitches, idempotencyKeys, providerSettings, queueOutbox, dataMigrationsTable, upgradeHistory, rowSecurityApplied, events, references, counters]
>>>>>>> e3eef1e68 (RS5h: counters kept on write)
  .map(table => ({ table: getTableName(table), owner: KERNEL_OWNER, opened: [] }))

let coreTables: readonly RowTable[] | undefined

/** Core's tables with their owners and openings, registered once at start (`exports/register-modules.ts`). */
export function registerCoreTables(tables: readonly RowTable[]): void {
  coreTables = tables
}

/** What `registerCoreTables` was given; throws before it was, so nothing runs with core's tables unguarded. */
export function registeredCoreTables(): readonly RowTable[] {
  if (!coreTables) throw new Error('Row-level security: core\'s tables are not registered (exports/register-modules.ts)')
  return coreTables
}

/** The schemas the step guards: SHADE's tables, and drizzle's migration history (read by all, written by the owner). */
const TABLE_SCHEMA = 'public'
const HISTORY_SCHEMA = 'drizzle'

const ident = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** Each verb's owners: the table's own and every opening that names the verb. */
export function ownersByVerb(table: RowTable): Record<RowVerb, string[]> {
  const owners = Object.fromEntries(ROW_VERBS.map(verb => [verb, [table.owner]])) as Record<RowVerb, string[]>
  for (const opening of table.opened) {
    for (const verb of opening.verbs) if (!owners[verb].includes(opening.to)) owners[verb].push(opening.to)
  }
  return owners
}

/**
 * The statements that put `table`'s policies in place, one per verb: `shade_select` (`using`), `shade_insert` (`with
 * check`), `shade_update` (both) and `shade_delete` (`using`), each passing a statement whose owner is one of the
 * verb's owners in the one tenant. An unguarded table is open to every owner for select alone (`shade_unguarded`): its
 * writes stay its owner's. The policies the table had are dropped first (`existing`).
 */
export function tablePolicySql(table: RowTable, existing: readonly string[] = []): string[] {
  const name = `${ident(TABLE_SCHEMA)}.${ident(table.table)}`
  const owners = ownersByVerb(table)
  return [
    `alter table ${name} enable row level security`,
    ...existing.map(policy => `drop policy ${ident(policy)} on ${name}`),
    table.unguarded !== undefined
      ? `create policy shade_unguarded on ${name} for select using (true)`
      : `create policy shade_select on ${name} for select using (${scopeCheckSql(owners.select)})`,
    `create policy shade_insert on ${name} for insert with check (${scopeCheckSql(owners.insert)})`,
    `create policy shade_update on ${name} for update using (${scopeCheckSql(owners.update)}) with check (${scopeCheckSql(owners.update)})`,
    `create policy shade_delete on ${name} for delete using (${scopeCheckSql(owners.delete)})`
  ]
}

/** Every declaration as the step reads it, checked: one owner per table, openings only to another owner. */
function checked(tables: readonly RowTable[]): Map<string, RowTable> {
  const byName = new Map<string, RowTable>()
  for (const table of tables) {
    const before = byName.get(table.table)
    if (before && before.owner !== table.owner) throw new Error(`Row-level security: table ${table.table} has two owners, ${before.owner} and ${table.owner}`)
    if (table.unguarded !== undefined && !table.unguarded.trim()) throw new Error(`Row-level security: table ${table.table} is unguarded with no reason`)
    if (table.unguarded !== undefined && table.opened.length) throw new Error(`Row-level security: table ${table.table} is unguarded and opened too`)
    for (const opening of table.opened) {
      if (opening.to === table.owner) throw new Error(`Row-level security: table ${table.table} is opened to its own owner ${table.owner}`)
      if (!opening.why.trim()) throw new Error(`Row-level security: table ${table.table}'s opening to ${opening.to} gives no reason`)
    }
    byName.set(table.table, before ? { ...before, opened: [...before.opened, ...table.opened] } : table)
  }
  return byName
}

/** How long the step waits for one table's lock before it gives up: a long reader never holds every statement behind it. */
const LOCK_TIMEOUT = '10s'
/** The one row of `row_security_applied`. */
const APPLIED = 'policies'

/**
 * The row-security step, as the database's owner, in one transaction: every table of the schema gets row-level
 * security, every table in `tables` its policies anew from the declarations, and drizzle's migration history a policy
 * that lets the running role read it and write nothing. A table that is in the schema and not in `tables` (a module
 * not loaded, a table made by hand) keeps whatever policies it had, or none: nothing for the running role. The narrow
 * views (`narrow-views.ts`) are made anew too, each showing rows only to the readers `viewReaders` names for it
 * (`moduleViewReaders`), none to any other owner. Idempotent.
 *
 * Its statements take ACCESS EXCLUSIVE on every table, so it runs only when needed: when the statements it would write
 * and the policies and views it finds hash to what it last left (`row_security_applied`), it writes nothing. A policy
 * or a view changed by hand changes the hash, and is written over. One step runs at a time (an advisory lock), and
 * each table's lock is waited for at most `LOCK_TIMEOUT`: then the step fails, and the start with it.
 */
export async function applyRowSecurity(owner: Database, tables: readonly RowTable[], viewReaders: readonly ViewReader[] = []): Promise<void> {
  const declared = checked(tables)
  await owner.transaction(async (tx) => {
    await advisoryLock(tx, 'row-security')
    await tx.execute(sql.raw(`set local lock_timeout = '${LOCK_TIMEOUT}'`))
    const before = await planRowSecurity(tx, declared, viewReaders)
    const [last] = await tx.select({ hash: rowSecurityApplied.hash }).from(rowSecurityApplied).where(eq(rowSecurityApplied.id, APPLIED))
    if (last?.hash === before.hash) return
    await tx.execute(sql.raw(before.statements.join(';\n')))
    // What the next step finds when nothing changes meanwhile: the statements it would write, and what they left.
    const { hash } = await planRowSecurity(tx, declared, viewReaders)
    await tx.insert(rowSecurityApplied).values({ id: APPLIED, hash })
      .onConflictDoUpdate({ target: rowSecurityApplied.id, set: { hash, appliedAt: new Date() } })
  })
}

/** The step's statements for the schema as it is, and a hash of them with the policies and narrow views it finds. */
async function planRowSecurity(tx: DbOrTx, declared: Map<string, RowTable>, viewReaders: readonly ViewReader[]): Promise<{ statements: string[], hash: string }> {
  const present = await tx.execute<{ schema: string, table: string, secured: boolean, policies: string[] | null, definitions: string[] | null }>(sql`
    select n.nspname as schema, c.relname as table, c.relrowsecurity as secured,
      (select array_agg(p.polname order by p.polname) from pg_policy p where p.polrelid = c.oid) as policies,
      (select array_agg(concat_ws(' ', p.polname, p.polcmd, p.polroles::text, pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) order by p.polname)
        from pg_policy p where p.polrelid = c.oid) as definitions
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname in (${TABLE_SCHEMA}, ${HISTORY_SCHEMA})
    order by n.nspname, c.relname`)
  const views = await tx.execute<{ view: string, definition: string, options: string[] | null }>(sql`
    select c.relname as view, pg_get_viewdef(c.oid) as definition, c.reloptions as options
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'v' and n.nspname = ${TABLE_SCHEMA} and c.relname in ${NARROW_VIEWS.map(view => view.view)}
    order by c.relname`)
  const statements: string[] = []
  for (const row of present) {
    const policies = row.policies ?? []
    if (row.schema === HISTORY_SCHEMA) {
      const name = `${ident(HISTORY_SCHEMA)}.${ident(row.table)}`
      statements.push(`alter table ${name} enable row level security`, ...policies.map(policy => `drop policy ${ident(policy)} on ${name}`), `create policy shade_read on ${name} for select using (true)`)
      continue
    }
    const table = declared.get(row.table)
    if (table) statements.push(...tablePolicySql(table, policies))
    else statements.push(`alter table ${ident(TABLE_SCHEMA)}.${ident(row.table)} enable row level security`)
  }
  const tablesPresent = new Set(present.filter(row => row.schema === TABLE_SCHEMA).map(row => row.table))
  for (const view of NARROW_VIEWS) if (tablesPresent.has(view.from)) statements.push(...narrowViewSql(view, viewReaders.filter(each => each.view === view.view).map(each => each.reader)))
  const hash = createHash('sha256').update(JSON.stringify({ statements, present, views })).digest('hex')
  return { statements, hash }
}

/**
 * The tables of `tables` (every table of the schema when not given) that exist without row-level security switched
 * on, by name: the start refuses to run with any (`assertRowSecurity`) and the doctor reports them. A declared table
 * that does not exist yet is not one.
 */
export async function rowSecurityProblems(db: DbOrTx, tables?: readonly string[]): Promise<string[]> {
  if (tables && !tables.length) return []
  const rows = await db.execute<{ table: string }>(sql`
    select c.relname as table from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${TABLE_SCHEMA} and c.relkind in ('r', 'p') and not c.relrowsecurity
      ${tables ? sql`and c.relname in ${[...tables]}` : sql``}
    order by c.relname`)
  return rows.map(row => row.table)
}

/** Throws when a table of `tables` has no row-level security: the start stops rather than run without it. */
export async function assertRowSecurity(db: DbOrTx, tables: readonly string[]): Promise<void> {
  const missing = await rowSecurityProblems(db, tables)
  if (!missing.length) return
  const shown = missing.slice(0, 5).join(', ') + (missing.length > 5 ? `, and ${missing.length - 5} more` : '')
  throw new Error(`Row-level security is off on ${missing.length === 1 ? 'a table' : `${missing.length} tables`} (${shown}). `
    + 'The owner switches it on after the migrations: run the console\'s migrate, or start the admin container with MIGRATE_ON_START.')
}
