import { getTableColumns, getTableName, is } from 'drizzle-orm'
import { PgTable, timestamp, uuid } from 'drizzle-orm/pg-core'

/** Shared column builders so every table uses the same conventions. */
export const id = () => uuid('id').primaryKey().defaultRandom()
export const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date())

/** Zod enum options as the non-empty tuple `pgEnum` expects, so values stay defined in the `shared/` schemas. */
export const enumValues = <T extends string>(schema: { options: readonly T[] }) => schema.options as [T, ...T[]]

/** The secret columns of each marked table, by their names in the database. */
const secretColumns = new WeakMap<PgTable, readonly string[]>()

/**
 * Marks columns of a table secret, right after the table is defined: what signs someone in or opens something (a
 * password, a session or API token, its hash, a sealed value, a two-factor secret, a URL that is itself the key).
 * Whoever reads the database for a person, such as Shade Desk's read-only role, leaves them out (the console's
 * `schema --secrets`). Marked once per table; `keys` are the table's own column keys, so a renamed column fails to
 * type-check here.
 */
export function markSecret<T extends PgTable>(table: T, keys: readonly (keyof T['_']['columns'] & string)[]): void {
  if (secretColumns.has(table)) throw new Error('The table\'s secret columns are marked already')
  const marked = new Set<string>(keys)
  secretColumns.set(table, Object.entries(getTableColumns(table)).filter(([key]) => marked.has(key)).map(([, column]) => column.name))
}

/** A column marked secret, by its table's and its own name in the database. */
export interface SecretColumn {
  table: string
  column: string
}

/** The columns marked secret (`markSecret`) among `tables`, a module's exports or a plugin's `db.tables`: anything else in it is passed over. */
export function secretColumnsIn(tables: Iterable<unknown>): SecretColumn[] {
  const found: SecretColumn[] = []
  for (const table of tables) {
    if (!is(table, PgTable)) continue
    for (const column of secretColumns.get(table) ?? []) found.push({ table: getTableName(table), column })
  }
  return found
}
