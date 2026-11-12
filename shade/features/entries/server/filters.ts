import { columnName } from '../shared/index.ts'
import type { EntryFilter, FilterOperator } from '../shared/entries.ts'
import type { FieldDescriptor } from '../../../fields/index.ts'
import type { ValidationIssue } from '../../../kernel/common.ts'
import { and, asc, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { validation } from '../../../kernel/errors.ts'
import { likePattern, normalizeUuid } from '../../../kernel/service-helpers.ts'
import { column, type Model } from './model.ts'
import { fieldType } from '../../../fields/index.ts'
import { serverFieldType, type FilterValueType } from '../../../fields/server/index.ts'

/*
 * `where` / `sort` / `search` of entry lists → SQL. Paths address columns of the entry's own table: scalar fields,
 * group members (`seo.noindex`) and single relations (`author` → `author_id`). Everything else (repeaters, many
 * relations, links, media, JSON) is refused with VALIDATION, as are operators and values that do not fit the
 * column's type. Values are always bound parameters.
 */

type ValueType = FilterValueType

interface Target {
  column: PgColumn
  type: ValueType
  /** `numeric` columns are compared as strings by the driver. */
  numeric: boolean
  /** A number column's values: a comparison beyond them is refused, as Postgres would with an error. */
  range?: { min: number, max: number, integer: boolean }
}

const OPERATORS: Record<ValueType, readonly FilterOperator[]> = {
  text: ['eq', 'ne', 'in', 'nin', 'contains', 'exists', 'gt', 'gte', 'lt', 'lte'],
  number: ['eq', 'ne', 'in', 'nin', 'gt', 'gte', 'lt', 'lte', 'exists'],
  boolean: ['eq', 'ne', 'exists'],
  date: ['eq', 'ne', 'in', 'nin', 'gt', 'gte', 'lt', 'lte', 'exists'],
  datetime: ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'exists'],
  uuid: ['eq', 'ne', 'in', 'nin', 'exists']
}

const MAX_IN = 100

/** The filterable column for a dotted field path on `table` (main or versions), or null. */
function resolvePath(fields: readonly FieldDescriptor[], table: PgTable, path: string): Target | null {
  const segments = path.split('.')
  let level = fields
  const prefix: string[] = []
  for (const [index, segment] of segments.entries()) {
    const field = level.find(candidate => candidate.name === segment)
    if (!field) return null
    const last = index === segments.length - 1
    const nested = fieldType(field).nested?.(field)
    if (nested?.table === 'same' && !last) {
      prefix.push(field.name)
      level = nested.fields
      continue
    }
    if (!last) return null
    const found = serverFieldType(field).filter?.(field)
    if (!found) return null
    const name = columnName(...prefix, field.name)
    return { column: column(table, found.suffix ? `${name}_${found.suffix}` : name), type: found.type, numeric: !!found.numeric, ...(found.range ? { range: found.range } : {}) }
  }
  return null
}

/** Checks and converts one comparison value; returns an issue message (and its key) when it does not fit. */
function convert(target: Target, value: unknown): { ok: true, value: unknown } | { ok: false, message: string, key: string } {
  switch (target.type) {
    case 'text':
      return typeof value === 'string' && value.length <= 500 ? { ok: true, value } : { ok: false, message: 'Expected a string', key: 'entries.errors.expectedString' }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, message: 'Expected a number', key: 'common.errors.expectedNumber' }
      const range = target.range
      if (range && (value < range.min || value > range.max || (range.integer && !Number.isInteger(value)))) {
        return { ok: false, message: 'Expected a number this field can hold', key: 'entries.errors.numberOutOfRange' }
      }
      return { ok: true, value: target.numeric ? String(value) : value }
    }
    case 'boolean':
      return typeof value === 'boolean' ? { ok: true, value } : { ok: false, message: 'Expected true or false', key: 'common.errors.expectedBoolean' }
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
        ? { ok: true, value }
        : { ok: false, message: 'Expected a date (YYYY-MM-DD)', key: 'entries.errors.expectedDate' }
    case 'datetime': {
      const date = typeof value === 'string' ? new Date(value) : null
      return date && !Number.isNaN(date.getTime()) ? { ok: true, value: date } : { ok: false, message: 'Expected an ISO date-time', key: 'entries.errors.expectedDateTime' }
    }
    case 'uuid': {
      const id = typeof value === 'string' ? normalizeUuid(value) : null
      return id ? { ok: true, value: id } : { ok: false, message: 'Expected an id', key: 'entries.errors.expectedId' }
    }
  }
}

/**
 * Builds the `where` condition. Throws VALIDATION listing every bad path, operator or value
 * (issue paths `where.<field>.<op>`).
 */
export function whereSql(model: Model, table: PgTable, where: EntryFilter | undefined): SQL | undefined {
  if (!where) return undefined
  const conditions: SQL[] = []
  const issues: ValidationIssue[] = []
  for (const [path, ops] of Object.entries(where)) {
    const target = resolvePath(model.fields, table, path)
    if (!target) {
      issues.push({ path: `where.${path}`, message: `"${path}" is not a filterable field of ${model.config.labels.plural}` })
      continue
    }
    for (const [op, raw] of Object.entries(ops) as [FilterOperator, unknown][]) {
      const at = `where.${path}.${op}`
      if (!OPERATORS[target.type].includes(op)) {
        issues.push({ path: at, message: `Operator "${op}" does not apply to this field` })
        continue
      }
      if (op === 'exists') {
        if (typeof raw !== 'boolean') issues.push({ path: at, message: 'Expected true or false', key: 'common.errors.expectedBoolean' })
        else conditions.push(raw ? isNotNull(target.column) : isNull(target.column))
        continue
      }
      if (op === 'in' || op === 'nin') {
        if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_IN) {
          issues.push({ path: at, message: `Expected a list of 1–${MAX_IN} values` })
          continue
        }
        const values: unknown[] = []
        for (const item of raw) {
          const converted = convert(target, item)
          if (converted.ok) values.push(converted.value)
          else issues.push({ path: at, message: converted.message, key: converted.key })
        }
        // `nin` keeps rows where the column is null, like `ne`.
        conditions.push(op === 'in' ? inArray(target.column, values) : or(isNull(target.column), notInArray(target.column, values))!)
        continue
      }
      const converted = convert(target, raw)
      if (!converted.ok) {
        issues.push({ path: at, message: converted.message, key: converted.key })
        continue
      }
      const value = converted.value
      switch (op) {
        case 'eq':
          conditions.push(eq(target.column, value))
          break
        case 'ne':
          conditions.push(or(isNull(target.column), ne(target.column, value))!)
          break
        case 'gt':
          conditions.push(gt(target.column, value))
          break
        case 'gte':
          conditions.push(gte(target.column, value))
          break
        case 'lt':
          conditions.push(lt(target.column, value))
          break
        case 'lte':
          conditions.push(lte(target.column, value))
          break
        case 'contains':
          conditions.push(ilike(target.column, likePattern(value as string)))
          break
      }
    }
  }
  if (issues.length) throw validation({ key: 'entries.errors.invalidFilter' }, 'Invalid filter', issues)
  return conditions.length ? and(...conditions) : undefined
}

/** System sort keys and the main-table columns they use. */
const SYSTEM_SORT: Record<string, string> = {
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  publishedAt: 'published_at',
  status: 'status'
}

/**
 * `ORDER BY` for `sort` (`title`, `-updatedAt`, `seo.title`): a filterable field path on `table`, or a system key on
 * `systemTable` (the main table, which holds publishing and audit columns). Ties are broken by `tieBreaker`.
 */
export function orderSql(model: Model, table: PgTable, systemTable: PgTable, sort: string, tieBreaker: PgColumn): SQL[] {
  const descending = sort.startsWith('-')
  const key = descending ? sort.slice(1) : sort
  const direction = descending ? desc : asc
  const system = SYSTEM_SORT[key]
  if (system && (system !== 'status' || model.drafts)) return [direction(column(systemTable, system)), direction(tieBreaker)]
  const target = resolvePath(model.fields, table, key)
  if (!target) throw validation({ key: 'entries.errors.invalidSort' }, 'Invalid sort', [{ path: 'sort', message: `Cannot sort by "${key}"` }])
  return [direction(target.column), direction(tieBreaker)]
}

/** `search` on the title field (ILIKE, wildcards escaped); undefined when there is nothing to search. */
/** Field kinds whose text the list search looks in, besides the title. */
const SEARCHED_KINDS = new Set(['text', 'textarea', 'slug', 'email', 'url'])

/**
 * The list search: the title field and every other top-level text field (text, textarea, slug, email, url) of the
 * entry, case-insensitive, in the default language. Fields inside groups and repeaters are not searched.
 */
export function searchSql(model: Model, table: PgTable, search: string | undefined): SQL | undefined {
  if (!search) return undefined
  const names = [...new Set([...(model.titleField ? [model.titleField] : []), ...model.fields.filter(field => SEARCHED_KINDS.has(field.kind)).map(field => field.name)])]
  const pattern = likePattern(search)
  const columns = names.flatMap((name) => {
    try {
      return [column(table, columnName(name))]
    } catch {
      return []
    }
  })
  return columns.length ? or(...columns.map(found => ilike(found, pattern))) : undefined
}
