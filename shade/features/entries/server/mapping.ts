import { columnName, propertyName, tableName } from '../shared/index.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { FieldDescriptor } from '../../../fields/index.ts'
import { fieldType } from '../../../fields/index.ts'
import { serverFieldType } from '../../../fields/server/index.ts'
import { asc, eq, inArray } from 'drizzle-orm'
import { childTable, column, type Side } from './model.ts'

/*
 * Row ↔ data mapping, shared by every entry function (shade-docs: content/4.developers/2.collections.md):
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
    // Repeater items carry their row id, so a save can update them in place (their translations stay attached).
    const values: unknown[] = list.items
      ? (await loadData(db, side, list.items, childRows, list.path)).map((item, index) => ({ id: String(childRows[index]!.id), ...item }))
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

/** Old item id → stored item id, for every repeater item written (translations follow their items). */
export type ItemIds = Map<string, string>

/**
 * Writes the child rows of one parent (repeaters and many relations, recursively) from `data`'s lists, inside the
 * caller's transaction, and returns where each item went.
 * - Main side: repeater items with the `id` of one of this parent's rows update that row in place (position and
 *   values); other items are inserted; rows no item points at are deleted (their children and translations cascade).
 * - Versions side: snapshots are immutable, so every item is inserted as a new row.
 * - Many relations: the join rows are replaced.
 */
export async function writeLists(tx: DbOrTx, side: Side, fields: readonly FieldDescriptor[], parentId: string | number, data: Data, basePath: readonly string[] = [], ids: ItemIds = new Map()): Promise<ItemIds> {
  for (const list of listFields(fields, basePath)) {
    const table = childTable(side, list.path)
    const parent = column(table, 'parent_id')
    const idColumn = column(table, 'id')
    let holder: Data | undefined = data
    for (const group of list.prefix) holder = holder?.[group] as Data | undefined
    const items = (holder?.[list.field.name] as unknown[] | undefined) ?? []

    if (!list.items) {
      await tx.delete(table).where(eq(parent, parentId))
      const target = propertyName(joinTargetColumn(list.joins!))
      if (items.length) await tx.insert(table).values(items.map((id, position) => ({ parentId, position, [target]: id })) as never)
      continue
    }

    const itemFields = list.items
    const existing = side.kind === 'main'
      ? new Set((await tx.select({ id: idColumn }).from(table).where(eq(parent, parentId)) as { id: string }[]).map(row => row.id))
      : new Set<string>()
    const kept = new Set(items.map(item => (item as Data).id).filter((id): id is string => typeof id === 'string' && existing.has(id)))
    const gone = [...existing].filter(id => !kept.has(id))
    if (gone.length) await tx.delete(table).where(inArray(idColumn, gone))

    for (const [position, raw] of items.entries()) {
      const item = raw as Data
      const values = { ...toColumns(itemFields, item), parentId, position }
      let stored: string
      if (typeof item.id === 'string' && kept.has(item.id)) {
        await tx.update(table).set(values as never).where(eq(idColumn, item.id))
        stored = item.id
      } else {
        const [row] = await tx.insert(table).values(values as never).returning({ id: idColumn }) as { id: string }[]
        stored = row!.id
      }
      if (typeof item.id === 'string') ids.set(item.id, stored)
      await writeLists(tx, side, itemFields, stored, item, list.path, ids)
    }
  }
  return ids
}
