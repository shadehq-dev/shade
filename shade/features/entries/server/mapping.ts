import { columnName, propertyName, tableName } from '../shared'
import type { DbOrTx } from '../../../platform/db'
import type { FieldDescriptor, RelationField, RepeaterField } from '../shared/fields'
import type { LinkValue } from '../shared/values'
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

type ListField = { field: RepeaterField | RelationField, path: string[], prefix: string[] }

/** Repeaters and many relations at this table level (looking through groups), with their full field paths. */
function listFields(fields: readonly FieldDescriptor[], basePath: readonly string[], prefix: string[] = []): ListField[] {
  const out: ListField[] = []
  for (const field of fields) {
    if (field.kind === 'group') out.push(...listFields(field.fields, basePath, [...prefix, field.name]))
    else if (field.kind === 'repeater' || (field.kind === 'relation' && field.many)) {
      out.push({ field, path: [...basePath, ...prefix, field.name], prefix })
    }
  }
  return out
}

const joinTargetColumn = (field: RelationField) => `${tableName(field.to)}_id`

/** Column values of `data` for this table's own columns (child tables are written by `writeLists`). */
export function toColumns(fields: readonly FieldDescriptor[], data: Data | null | undefined, prefix: string[] = []): Row {
  const row: Row = {}
  for (const field of fields) {
    const value = data?.[field.name]
    const name = columnName(...prefix, field.name)
    const prop = propertyName(name)
    switch (field.kind) {
      case 'number':
        row[prop] = value === null || value === undefined ? null : field.decimals ? String(value) : value
        break
      case 'toggle':
        row[prop] = value ?? false
        break
      case 'date':
        row[prop] = value === null || value === undefined ? null : field.time ? new Date(value as string) : value
        break
      case 'blocks':
        row[prop] = value ?? []
        break
      case 'image':
      case 'file':
        row[propertyName(`${name}_id`)] = (value as { mediaId?: string } | null | undefined)?.mediaId ?? null
        break
      case 'relation':
        if (!field.many) row[propertyName(`${name}_id`)] = value ?? null
        break
      case 'link': {
        const link = value as LinkValue | null | undefined
        row[propertyName(`${name}_kind`)] = link?.kind ?? null
        row[propertyName(`${name}_page_id`)] = link?.kind === 'page' ? link.pageId : null
        row[propertyName(`${name}_url`)] = link?.kind === 'url' ? link.url : null
        row[propertyName(`${name}_anchor`)] = link?.kind === 'page' ? link.anchor ?? null : null
        row[propertyName(`${name}_new_tab`)] = link?.newTab ?? false
        break
      }
      case 'group':
        Object.assign(row, toColumns(field.fields, value as Data | null | undefined, [...prefix, field.name]))
        break
      case 'repeater':
        break
      default:
        row[prop] = value ?? null
    }
  }
  return row
}

type Lookups = Map<string, Map<string, unknown[]>>

/** Nested data of one row, given its child rows already loaded into `lookups` (path → parent key → values). */
function fromColumns(fields: readonly FieldDescriptor[], row: Row, lookups: Lookups, key: string, basePath: readonly string[], prefix: string[] = []): Data {
  const data: Data = {}
  for (const field of fields) {
    const name = columnName(...prefix, field.name)
    const prop = propertyName(name)
    const listValues = () => lookups.get([...basePath, ...prefix, field.name].join('.'))?.get(key) ?? []
    switch (field.kind) {
      case 'number': {
        const value = row[prop]
        data[field.name] = value === null || value === undefined ? null : Number(value)
        break
      }
      case 'date': {
        const value = row[prop]
        data[field.name] = value instanceof Date ? value.toISOString() : value ?? null
        break
      }
      case 'image':
      case 'file': {
        const id = row[propertyName(`${name}_id`)]
        data[field.name] = id ? { mediaId: id } : null
        break
      }
      case 'relation':
        data[field.name] = field.many ? listValues() : row[propertyName(`${name}_id`)] ?? null
        break
      case 'link': {
        const kind = row[propertyName(`${name}_kind`)]
        const newTab = row[propertyName(`${name}_new_tab`)] === true
        if (kind === 'page' && row[propertyName(`${name}_page_id`)]) {
          const anchor = row[propertyName(`${name}_anchor`)]
          data[field.name] = { kind: 'page', pageId: row[propertyName(`${name}_page_id`)], ...(anchor ? { anchor } : {}), newTab }
        } else if (kind === 'url') {
          data[field.name] = { kind: 'url', url: row[propertyName(`${name}_url`)], newTab }
        } else {
          data[field.name] = null
        }
        break
      }
      case 'group':
        data[field.name] = fromColumns(field.fields, row, lookups, key, basePath, [...prefix, field.name])
        break
      case 'repeater':
        data[field.name] = listValues()
        break
      case 'toggle':
        data[field.name] = row[prop] === true
        break
      case 'blocks':
        data[field.name] = row[prop] ?? []
        break
      default:
        data[field.name] = row[prop] ?? null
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
    const values: unknown[] = list.field.kind === 'repeater'
      ? await loadData(db, side, list.field.fields, childRows, list.path)
      : childRows.map(child => child[propertyName(joinTargetColumn(list.field as RelationField))])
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

    if (list.field.kind === 'repeater') {
      const repeater = list.field
      const rows = items.map((item, position) => ({ ...toColumns(repeater.fields, item as Data), parentId, position }))
      const inserted = await tx.insert(table).values(rows as never).returning({ id: column(table, 'id') }) as { id: string }[]
      for (const [index, item] of items.entries()) {
        await writeLists(tx, side, repeater.fields, inserted[index]!.id, item as Data, list.path)
      }
    } else {
      const target = propertyName(joinTargetColumn(list.field))
      await tx.insert(table).values(items.map((id, position) => ({ parentId, position, [target]: id })) as never)
    }
  }
}
