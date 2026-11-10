import { inArray } from 'drizzle-orm'
import { linesOf } from '../../../fields/textarea/shared.ts'
import type { PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { fieldType, hasTranslatable, isTranslatable } from '../../../fields/index.ts'
import { serverFieldType } from '../../../fields/server.ts'
import { Id } from '../../../kernel/common.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { columnName, propertyName } from '../shared/index.ts'
import type { EntrySchemaMode } from '../shared/zod.ts'
import type { FieldDescriptor } from '../../../fields/index.ts'
import type { Data, ItemIds, Row } from './mapping.ts'
import { childTable, column, type Side } from './model.ts'

/*
 * Text in the site's other languages (decision 0005, "Implementation design"). The default language lives in the
 * entry's own columns; every other language is a `Translation`: the same shape as entry data, holding only
 * translatable fields — group members as objects, repeater items as `{ id, …members }` (matched to the stored item
 * by id). Stored per table in its `<table>_locales` table. A json field is one value (a page's tree holds every language itself, decision 0014),
 * so it is never translated here.
 */

/** Text of one language, shaped like entry data but with translatable fields only. */
export type Translation = Data
/** Every language other than the default: language code → translation. */
export type Translations = Record<string, Translation>

/** Translatable columns at one table level, with the property path into the translation (`seo.title`). */
interface Level {
  /** Field path of the table (`''`, `items`, `items.children`). */
  path: string
  /** Translatable fields of this table, with the group names leading to them. */
  fields: { field: FieldDescriptor, prefix: string[] }[]
  /** Repeaters stored in child tables below this level. */
  repeaters: { field: FieldDescriptor, prefix: string[], items: readonly FieldDescriptor[] }[]
}

function levelOf(fields: readonly FieldDescriptor[], path: string, prefix: string[] = [], level: Level = { path, fields: [], repeaters: [] }): Level {
  for (const field of fields) {
    const nested = fieldType(field).nested?.(field)
    if (nested?.table === 'same') levelOf(nested.fields, path, [...prefix, field.name], level)
    else if (nested) level.repeaters.push({ field, prefix, items: nested.fields })
    else if (isTranslatable(field)) level.fields.push({ field, prefix })
  }
  return level
}

const getIn = (data: Data | undefined, path: readonly string[]): unknown => path.reduce<unknown>((node, key) => (node as Data | undefined)?.[key], data)
function setIn(data: Data, path: readonly string[], value: unknown): void {
  let node = data
  for (const key of path.slice(0, -1)) node = (node[key] ??= {}) as Data
  node[path[path.length - 1]!] = value
}

const localeTable = (side: Side, path: string): PgTable | undefined => side.locales[path]

// ─── reading ─────────────────────────────────────────────────────────────────────────────────────

/** Every language's translation of `rows` (main or version rows), aligned with `rows`. Two queries per level. */
export async function loadTranslations(db: DbOrTx, side: Side, fields: readonly FieldDescriptor[], rows: Row[]): Promise<Translations[]> {
  const keys = rows.map(row => row.id as string | number)
  const byKey = await loadLevel(db, side, fields, '', keys)
  return keys.map(key => byKey.get(String(key)) ?? {})
}

async function loadLevel(db: DbOrTx, side: Side, fields: readonly FieldDescriptor[], path: string, keys: (string | number)[]): Promise<Map<string, Translations>> {
  const out = new Map<string, Translations>()
  if (!keys.length) return out
  const level = levelOf(fields, path)
  const table = localeTable(side, path)
  if (table && level.fields.length) {
    const rows = await db.select().from(table).where(inArray(column(table, 'parent_id'), keys)) as Row[]
    for (const row of rows) {
      const translation: Translation = {}
      for (const { field, prefix } of level.fields) {
        const read = serverFieldType(field).fromColumns
        const access = { prop: (suffix?: string) => propertyName(columnName(...prefix, field.name) + (suffix ? `_${suffix}` : '')) }
        const value = read ? read(field, row, access) : row[access.prop()] ?? null
        if (value !== null && value !== undefined) setIn(translation, [...prefix, field.name], value)
      }
      const parent = String(row.parentId)
      out.set(parent, { ...out.get(parent), [row.locale as string]: translation })
    }
  }
  for (const repeater of level.repeaters) {
    if (!hasTranslatable(repeater.items)) continue
    const childPath = [path, ...repeater.prefix, repeater.field.name].filter(Boolean)
    const children = childTable(side, childPath)
    const childRows = await db.select({ id: column(children, 'id'), parentId: column(children, 'parent_id'), position: column(children, 'position') })
      .from(children).where(inArray(column(children, 'parent_id'), keys)) as { id: string, parentId: string | number, position: number }[]
    childRows.sort((a, b) => a.position - b.position)
    const nested = await loadLevel(db, side, repeater.items, childPath.join('.'), childRows.map(row => row.id))
    for (const child of childRows) {
      for (const [locale, translation] of Object.entries(nested.get(child.id) ?? {})) {
        const parent = String(child.parentId)
        const translations = out.get(parent) ?? {}
        const target = translations[locale] ?? {}
        const list = (getIn(target, [...repeater.prefix, repeater.field.name]) as Data[] | undefined) ?? []
        list.push({ id: child.id, ...translation })
        setIn(target, [...repeater.prefix, repeater.field.name], list)
        out.set(parent, { ...translations, [locale]: target })
      }
    }
  }
  return out
}

// ─── writing ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Replaces every language's text of one stored row (and of its repeater items) with `translations`, inside the
 * caller's transaction. Repeater items are matched by id: `ids` maps the ids in `translations` to the stored rows
 * (after a list write moved them); items without a stored row are dropped.
 */
export async function writeTranslations(tx: DbOrTx, side: Side, fields: readonly FieldDescriptor[], key: string | number, translations: Translations, ids: ItemIds = new Map()): Promise<void> {
  await writeLevel(tx, side, fields, '', [{ key, byLocale: translations }], ids)
}

async function writeLevel(
  tx: DbOrTx,
  side: Side,
  fields: readonly FieldDescriptor[],
  path: string,
  targets: { key: string | number, byLocale: Translations }[],
  ids: ItemIds
): Promise<void> {
  if (!targets.length) return
  const level = levelOf(fields, path)
  const table = localeTable(side, path)
  if (table) {
    await tx.delete(table).where(inArray(column(table, 'parent_id'), targets.map(target => target.key)))
    const rows: Row[] = []
    for (const { key, byLocale } of targets) {
      for (const [locale, translation] of Object.entries(byLocale)) {
        const row: Row = { parentId: key, locale }
        let any = false
        for (const { field, prefix } of level.fields) {
          const value = getIn(translation, [...prefix, field.name])
          if (value === null || value === undefined) continue
          any = true
          const access = { prop: (suffix?: string) => propertyName(columnName(...prefix, field.name) + (suffix ? `_${suffix}` : '')) }
          const write = serverFieldType(field).toColumns
          Object.assign(row, write ? write(field, value, access) : { [access.prop()]: value })
        }
        if (any) rows.push(row)
      }
    }
    if (rows.length) await tx.insert(table).values(rows as never)
  }
  for (const repeater of level.repeaters) {
    if (!hasTranslatable(repeater.items)) continue
    const childPath = [path, ...repeater.prefix, repeater.field.name].filter(Boolean)
    const children = childTable(side, childPath)
    const stored = new Set((await tx.select({ id: column(children, 'id') }).from(children)
      .where(inArray(column(children, 'parent_id'), targets.map(target => target.key))) as { id: string }[]).map(row => row.id))
    const byItem = new Map<string, Translations>()
    for (const { byLocale } of targets) {
      for (const [locale, translation] of Object.entries(byLocale)) {
        for (const item of (getIn(translation, [...repeater.prefix, repeater.field.name]) as Data[] | undefined) ?? []) {
          const id = typeof item.id === 'string' ? ids.get(item.id) ?? item.id : null
          if (!id || !stored.has(id)) continue
          const { id: _id, ...rest } = item
          byItem.set(id, { ...byItem.get(id), [locale]: rest })
        }
      }
    }
    // Items without any translation still need their old rows cleared.
    for (const id of stored) if (!byItem.has(id)) byItem.set(id, {})
    await writeLevel(tx, side, repeater.items, childPath.join('.'), [...byItem].map(([key, byLocale]) => ({ key, byLocale })), ids)
  }
}

// ─── merging ─────────────────────────────────────────────────────────────────────────────────────

const isEmpty = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

/**
 * The entry in one language: `data` (the default language) with `translation` laid over it. `missing` lists the
 * paths of translatable text that fell back to the default language (`title`, `items.2.label`,
 * `content.0.props.heading`), for the editor's warnings. Empty default text is not missing.
 */
export function applyTranslation(fields: readonly FieldDescriptor[], data: Data, translation: Translation | undefined, base = ''): { data: Data, missing: string[] } {
  const out: Data = { ...data }
  const missing: string[] = []
  const at = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = data[field.name]
    const translated = translation?.[field.name]
    const nested = fieldType(field).nested?.(field)
    if (nested?.table === 'same') {
      const merged = applyTranslation(nested.fields, (value as Data | null) ?? {}, translated as Translation | undefined, at(field.name))
      out[field.name] = merged.data
      missing.push(...merged.missing)
    } else if (nested) {
      const byId = new Map(((translated as Data[] | undefined) ?? []).map(item => [item.id, item]))
      out[field.name] = ((value as Data[] | null) ?? []).map((item, index) => {
        const merged = applyTranslation(nested.fields, item, byId.get(item.id) as Translation | undefined, `${at(field.name)}.${index}`)
        missing.push(...merged.missing)
        return merged.data
      })
    } else if (isTranslatable(field)) {
      if (!isEmpty(translated)) out[field.name] = translated
      else if (!isEmpty(value)) missing.push(at(field.name))
    }
  }
  return { data: out, missing }
}

// ─── input ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Schema of a translation sent by the editor for one language: translatable fields only, each optional and
 * nullable (null or missing falls back), checked like the field itself (`mode`); repeater items need the `id` of
 * the item they translate.
 */
export function translationSchema(fields: readonly FieldDescriptor[], mode: EntrySchemaMode): z.ZodType {
  const shape: Record<string, z.ZodType> = {}
  for (const field of fields) {
    const type = fieldType(field)
    const nested = type.nested?.(field)
    if (nested?.table === 'same') {
      if (hasTranslatable(nested.fields)) shape[field.name] = translationSchema(nested.fields, mode).optional()
    } else if (nested) {
      if (hasTranslatable(nested.fields)) {
        const item = (translationSchema(nested.fields, mode) as z.ZodObject).extend({ id: Id })
        shape[field.name] = z.array(item).max(1000).optional()
      }
    } else if (isTranslatable(field)) {
      const result = type.schema(field, {
        mode,
        required: false,
        object: () => z.never(),
        item: () => z.never(),
        presence: schema => schema
      })
      const value = 'complete' in result ? result.complete : result.value
      shape[field.name] = value.nullable().optional()
    }
  }
  return z.strictObject(shape)
}

/**
 * Keeps only what can be translated on the entry as it is: repeater items that still exist (by id), and drops empty
 * values (they fall back).
 */
export function cleanTranslation(fields: readonly FieldDescriptor[], data: Data, translation: Translation): Translation {
  const out: Translation = {}
  for (const field of fields) {
    const value = translation[field.name]
    if (value === undefined || value === null) continue
    const nested = fieldType(field).nested?.(field)
    if (nested?.table === 'same') {
      const cleaned = cleanTranslation(nested.fields, (data[field.name] as Data | null) ?? {}, value as Translation)
      if (Object.keys(cleaned).length) out[field.name] = cleaned
    } else if (nested) {
      const items = new Map(((data[field.name] as Data[] | null) ?? []).map(item => [item.id, item]))
      const cleaned = (value as Data[])
        .filter(item => items.has(item.id))
        .map(item => ({ id: item.id, ...cleanTranslation(nested.fields, items.get(item.id)!, item) }))
        .filter(item => Object.keys(item).length > 1)
      if (cleaned.length) out[field.name] = cleaned
    } else if (!isEmpty(value)) {
      out[field.name] = value
    }
  }
  return out
}

/**
 * VALIDATION issues for `lines` textareas (choice lists) translated with another number of lines than the default
 * language has: the lines are matched by position, so each must be translated in its place (decision 7). Paths are
 * relative to `data`, under `base`.
 */
export function lineCountIssues(fields: readonly FieldDescriptor[], data: Data, translation: Translation, base = ''): { path: string, message: string, key?: string }[] {
  const issues: { path: string, message: string, key?: string }[] = []
  const at = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = translation[field.name]
    if (value === undefined || value === null) continue
    const nested = fieldType(field).nested?.(field)
    if (nested?.table === 'same') {
      issues.push(...lineCountIssues(nested.fields, (data[field.name] as Data | null) ?? {}, value as Translation, at(field.name)))
    } else if (nested) {
      const items = (data[field.name] as Data[] | null) ?? []
      for (const item of value as Data[]) {
        const index = items.findIndex(candidate => candidate.id === item.id)
        if (index >= 0) issues.push(...lineCountIssues(nested.fields, items[index]!, item, at(`${field.name}.${index}`)))
      }
    } else if (field.kind === 'textarea' && (field as { lines?: boolean }).lines && linesOf(value).length && linesOf(value).length !== linesOf(data[field.name]).length) {
      issues.push({ path: at(field.name), message: 'Translate each line in its place: as many lines as the default language', key: 'entries.errors.translateLines' })
    }
  }
  return issues
}
