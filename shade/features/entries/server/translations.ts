import { inArray } from 'drizzle-orm'
import { blockView, textLists, getBlock, toNodeTree } from '../../../blocks'
import { linesOf } from '../../../fields/textarea/shared'
import type { PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import type { BlockNode } from '../../../blocks'
import { fieldType, hasTranslatable, isTranslatable } from '../../../fields'
import { serverFieldType } from '../../../fields/server'
import { Id } from '../../../platform/common'
import type { DbOrTx } from '../../../platform/db'
import { columnName, propertyName } from '../shared'
import type { EntrySchemaMode } from '../shared/zod'
import type { FieldDescriptor } from '../../../fields'
import type { Data, ItemIds, Row } from './mapping'
import { childTable, column, type Side } from './model'

/*
 * Text in the site's other languages (decision 0005, "Implementation design"). The default language lives in the
 * entry's own columns; every other language is a `Translation`: the same shape as entry data, holding only
 * translatable fields — group members as objects, repeater items as `{ id, …members }` (matched to the stored item
 * by id), a blocks field as `{ [blockId]: { prop: value } }`, where a block's repeater prop is again a list of
 * `{ id, …members }` (matched by the item's id). Stored per table in its `<table>_locales` table. A blocks field's
 * node tree (decision 0014) keeps the block ids, so its translations stay as they were: they are laid over its block
 * view (`blockView`) by id.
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
    } else if (field.kind === 'blocks' && isTranslatable(field)) {
      // Translated in the block view (by block id, as stored per language), stored as a node tree again (decision 0014).
      out[field.name] = toNodeTree(translateTree(blockView(value), (translated as Record<string, Data> | undefined) ?? {}, at(field.name), missing))
    } else if (isTranslatable(field)) {
      if (!isEmpty(translated)) out[field.name] = translated
      else if (!isEmpty(value)) missing.push(at(field.name))
    }
  }
  return { data: out, missing }
}

/**
 * What can be translated in a block type: its top-level text props, and its repeater props with their text members
 * (the items' translations are matched by item id, see `withItemIds` in shade/blocks/tree/utils.ts).
 */
function blockText(type: string): { props: string[], repeaters: { name: string, members: string[] }[] } {
  const definition = getBlock(type)
  const fields = definition?.fields ?? []
  return {
    props: fields.filter(field => !fieldType(field).nested && isTranslatable(field)).map(field => field.name),
    repeaters: fields.flatMap((field) => {
      const nested = fieldType(field).nested?.(field)
      if (!nested || nested.table === 'same') return []
      const members = nested.fields.filter(member => !fieldType(member).nested && isTranslatable(member)).map(member => member.name)
      return members.length ? [{ name: field.name, members }] : []
    }).concat(textLists(definition))
  }
}

const itemsOf = (value: unknown): Data[] => (Array.isArray(value) ? value.filter((item): item is Data => !!item && typeof item === 'object') : [])

function translateTree(tree: BlockNode[], overrides: Record<string, Data>, base: string, missing: string[]): BlockNode[] {
  return tree.map((node, index) => {
    const at = `${base}.${index}`
    const props = { ...node.props }
    const text = blockText(node.type)
    for (const name of text.props) {
      const translated = overrides[node.id]?.[name]
      if (!isEmpty(translated)) props[name] = translated
      else if (!isEmpty(node.props[name])) missing.push(`${at}.props.${name}`)
    }
    for (const { name, members } of text.repeaters) {
      if (!Array.isArray(node.props[name])) continue
      const byId = new Map(itemsOf(overrides[node.id]?.[name]).map(item => [item.id, item]))
      props[name] = itemsOf(node.props[name]).map((item, position) => {
        const translated = typeof item.id === 'string' ? byId.get(item.id) : undefined
        const out = { ...item }
        for (const member of members) {
          if (!isEmpty(translated?.[member])) out[member] = translated![member]
          else if (!isEmpty(item[member])) missing.push(`${at}.props.${name}.${position}.${member}`)
        }
        return out
      })
    }
    const children = node.children ? translateTree(node.children, overrides, `${at}.children`, missing) : undefined
    return { ...node, props, ...(children ? { children } : {}) }
  })
}

// ─── input ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Schema of a translation sent by the editor for one language: translatable fields only, each optional and
 * nullable (null or missing falls back), checked like the field itself (`mode`); repeater items need the `id` of
 * the item they translate; blocks `{ [blockId]: { prop: value } }`.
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
    } else if (field.kind === 'blocks' && isTranslatable(field)) {
      shape[field.name] = z.record(z.string().max(64), z.record(z.string(), z.unknown())).optional()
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
 * Keeps only what can be translated on the entry as it is: repeater items that still exist (by id), blocks that are
 * still in the tree and their translatable props, and drops empty values (they fall back).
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
    } else if (field.kind === 'blocks') {
      const nodes = new Map<string, BlockNode>()
      const collect = (tree: BlockNode[]) => tree.forEach((node) => {
        nodes.set(node.id, node)
        if (node.children) collect(node.children)
      })
      collect(blockView(data[field.name]))
      const cleaned: Record<string, Data> = {}
      for (const [id, props] of Object.entries(value as Record<string, Data>)) {
        const node = nodes.get(id)
        if (!node) continue
        const text = blockText(node.type)
        const kept: Data = Object.fromEntries(Object.entries(props).filter(([name, prop]) => text.props.includes(name) && !isEmpty(prop)))
        // Repeater props: items that still exist (by id), with their non-empty text members.
        for (const { name, members } of text.repeaters) {
          const stored = new Set(itemsOf(node.props[name]).map(item => item.id).filter(itemId => typeof itemId === 'string'))
          const items = itemsOf(props[name])
            .filter(item => typeof item.id === 'string' && stored.has(item.id))
            .map(item => ({ id: item.id, ...Object.fromEntries(members.filter(member => !isEmpty(item[member])).map(member => [member, item[member]])) }))
            .filter(item => Object.keys(item).length > 1)
          if (items.length) kept[name] = items
        }
        if (Object.keys(kept).length) cleaned[id] = kept
      }
      if (Object.keys(cleaned).length) out[field.name] = cleaned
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
export function lineCountIssues(fields: readonly FieldDescriptor[], data: Data, translation: Translation, base = ''): { path: string, message: string }[] {
  const issues: { path: string, message: string }[] = []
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
      issues.push({ path: at(field.name), message: 'Translate each line in its place: as many lines as the default language' })
    }
  }
  return issues
}
