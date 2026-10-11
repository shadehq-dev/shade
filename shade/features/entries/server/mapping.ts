import { columnName, propertyName, tableName } from '../shared'
import type { DbOrTx } from '../../../platform/db'
import type { FieldDescriptor } from '../shared/fields'
import { fieldType } from '../../../fields/shared'
import { serverFieldType } from '../../../fields/server'
import { asc, eq, inArray } from 'drizzle-orm'
import { childTable, column, type Side } from './model'

/*
 * Row ↔ data mapping, shared by every entry function (docs/collections.md):
 * - scalars, media, single relations, links and group members are columns of the entry's own table
 *   (group members prefixed: `seo.title` → `seo_title`);
 * - repeaters are child tables (`parent_id`, `position`, item columns), recursively;
 * - many relations are join tables (`parent_id`, `position`, `<target>_id`).
 * Rows use the generated Drizzle property names (`seoTitle`), see `propertyName`.
 */

export type Row = Record<string, unknown>
export type Data = Record<string, unknown>

/** A list at this table level: repeater items (child table rows) or the ids of a many relation (join table). */
type ListField = { field: FieldDescriptor, path: string[], prefix: string[], items?: readonly FieldDescriptor[], joins?: string }

/** Repeaters and many relations at this table level (looking through groups), with their full field paths. */
function listFields(fields: readonly FieldDescriptor[], basePath: readonly string[], prefix: string[] = []): ListField[] {
  const out: ListField[] = []
  for (const field of fields) {
    const type = fieldType(field)
    const nested = type.nested?.(field)
    const joins = type.joins?.(field)
    if (nested?.table === 'same') out.push(...listFields(nested.fields, basePath, [...prefix, field.name]))
    else if (nested) out.push({ field, path: [...basePath, ...prefix, field.name], prefix, items: nested.fields })
    else if (joins) out.push({ field, path: [...basePath, ...prefix, field.name], prefix, joins })
  }
  return out
}

const joinTargetColumn = (target: string) => `${tableName(target)}_id`

/** Drizzle property names of one field's columns: `prop()` for `<name>`, `prop('id')` for `<name>_id`. */
const accessOf = (name: string) => ({ prop: (suffix?: string) => propertyName(suffix ? `${name}_${suffix}` : name) })

/** Column values of `data` for this table's own columns (child tables are written by `writeLists`). */
export function toColumns(fields: readonly FieldDescriptor[], data: Data | null | undefined, prefix: string[] = []): Row {
  const row: Row = {}
  for (const field of fields) {
    const value = data?.[field.name]
    const type = fieldType(field)
    const nested = type.nested?.(field)
    if (nested?.table === 'same') {
      Object.assign(row, toColumns(nested.fields, value as Data | null | undefined, [...prefix, field.name]))
      continue
    }
    if (nested || type.joins?.(field)) continue
    const access = accessOf(columnName(...prefix, field.name))
    const write = serverFieldType(field).toColumns
    Object.assign(row, write ? write(field, value, access) : { [access.prop()]: value ?? null })
  }
  return row
}

type Lookups = Map<string, Map<string, unknown[]>>

/** Nested data of one row, given its child rows already loaded into `lookups` (path → parent key → values). */
function fromColumns(fields: readonly FieldDescriptor[], row: Row, lookups: Lookups, key: string, basePath: readonly string[], prefix: string[] = []): Data {
  const data: Data = {}
  for (const field of fields) {
    const type = fieldType(field)
    const nested = type.nested?.(field)
    if (nested?.table === 'same') {
      data[field.name] = fromColumns(nested.fields, row, lookups, key, basePath, [...prefix, field.name])
    } else if (nested || type.joins?.(field)) {
      data[field.name] = lookups.get([...basePath, ...prefix, field.name].join('.'))?.get(key) ?? []
    } else {
      const access = accessOf(columnName(...prefix, field.name))
      const read = serverFieldType(field).fromColumns
      data[field.name] = read ? read(field, row, access) : row[access.prop()] ?? null
    }
  }
  return data
}

/**
 * Assembles the data of `rows` (main or version rows, or child rows when recursing). One query per child table
 * and level, for all rows at once — never one per entry.
 */
export async function loadData(db: DbOrTx, side: Side, fields: readonly FieldDescriptor[], rows: Row[], basePath: readonly string[] = []): Promise<Data[]> {
  const keys = rows.map(row => row.id as string | number)
  const lookups: Lookups = new Map()
  for (const list of listFields(fields, basePath)) {
    const table = childTable(side, list.path)
    const parent = column(table, 'parent_id')
    const childRows = keys.length
      ? await db.select().from(table).where(inArray(parent, keys)).orderBy(asc(parent), asc(column(table, 'position'))) as Row[]
      : []
    const values: unknown[] = list.items
      ? await loadData(db, side, list.items, childRows, list.path)
      : childRows.map(child => child[propertyName(joinTargetColumn(list.joins!))])
    const byParent = new Map<string, unknown[]>()
    childRows.forEach((child, index) => {
      const parentKey = String(child.parentId)
      if (!byParent.has(parentKey)) byParent.set(parentKey, [])
      byParent.get(parentKey)!.push(values[index])
    })
    lookups.set(list.path.join('.'), byParent)
  }
  return rows.map(row => fromColumns(fields, row, lookups, String(row.id), basePath))
}

/**
 * Replaces the child rows of one parent (repeaters and many relations, recursively) with `data`'s lists:
 * delete (grandchildren cascade), then insert in position order. Run inside the caller's transaction.
 */
export async function writeLists(tx: DbOrTx, side: Side, fields: readonly FieldDescriptor[], parentId: string | number, data: Data, basePath: readonly string[] = []): Promise<void> {
  for (const list of listFields(fields, basePath)) {
    const table = childTable(side, list.path)
    await tx.delete(table).where(eq(column(table, 'parent_id'), parentId))
    let holder: Data | undefined = data
    for (const group of list.prefix) holder = holder?.[group] as Data | undefined
    const items = (holder?.[list.field.name] as unknown[] | undefined) ?? []
    if (!items.length) continue

    if (list.items) {
      const itemFields = list.items
      const rows = items.map((item, position) => ({ ...toColumns(itemFields, item as Data), parentId, position }))
      const inserted = await tx.insert(table).values(rows as never).returning({ id: column(table, 'id') }) as { id: string }[]
      for (const [index, item] of items.entries()) {
        await writeLists(tx, side, itemFields, inserted[index]!.id, item as Data, list.path)
      }
    } else {
      const target = propertyName(joinTargetColumn(list.joins!))
      await tx.insert(table).values(items.map((id, position) => ({ parentId, position, [target]: id })) as never)
    }
  }
}
