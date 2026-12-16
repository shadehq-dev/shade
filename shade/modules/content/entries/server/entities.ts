import { and, asc, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { getTableColumns, getTableName } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { fieldType, type FieldDescriptor } from '../../fields/index.ts'
import { serverFieldType, type FilterValueType } from '../../fields/server/index.ts'
import { entityActionNames, type EntityDeclaration, type EntityVerb } from '../../../../kernel/entities/index.ts'
import { emitEvents } from '../../../../kernel/events/index.ts'
import { inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import type { ModuleData } from '../../../../kernel/data/module-data.ts'
import type { ValidationIssue } from '../../../../kernel/common.ts'
import { INVALID_INPUT, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan, conditionOf, type Grant } from '../../../../kernel/permissions.ts'
import { likePattern, normalizeUuid } from '../../../../kernel/service-helpers.ts'
import { RecordListQuery, type EntityDescriptor, type EntityListColumn, type EntityListFilter, type RecordPage, type RecordRow } from '../shared/records.ts'
import { columnName, propertyName } from '../shared/naming.ts'
import { buildEntrySchema, mergePatch } from '../shared/zod.ts'
import { toColumns, type Data, type Row } from './mapping.ts'
import { underData } from './validate.ts'
import { entityEventName, entityEventSubject, registerEntityEvents, unregisterEntityEvents } from './entity-events.ts'
import { deletePersonalData, personalDataHash, registerPersonalDataPart, writePersonalData } from '../../../../kernel/personal-data/index.ts'
import { collectPersonalRows, scrubPersonalValues } from './personal.ts'

/*
 * The generated record service (RS5b): one per record entity, made from the declaration in the kernel and run on the
 * module's own handle (`db(ctx)`, RS3). It serves list (keyset paging, filters and sort from the field kinds, search
 * where a field asks for it), get, create, update by patch and delete (to the trash where the entity says so). Every
 * query it makes carries the declaration's row conditions (RS2b's `conditionOf`: an actor whose grant limits the
 * entity's action to their own rows sees only their own), and every write checks the field kinds' schemas and the
 * module's save checks (`checks`). The permission names come from the declaration (`<module>.<entity>.<verb>`,
 * renamed or merged by `permissions`).
 *
 * Every write also emits the entity's events (RS5c: `<module>.<entity>.created`, `.updated`, `.deleted`, declared by
 * `registerEntityEvents` beside this service) in the write's transaction, so the event exists exactly when the change
 * committed — and each event's audit line records the write's audit entry in the same transaction, with no
 * `recordAudit` call.
 *
 * The entity's fields must live in its main table: scalar fields and groups (`nested.table === 'same'`). A field that
 * plans a child table (a repeater, a many relation) is refused at registration — the first hand-written entities
 * move in RS5i.
 */

/** What `recordService` needs besides the declaration: the entity's main table and the module's own handle. */
export interface RecordServiceOptions {
  /** The entity's main table, with `id`, `createdAt`, `updatedAt`, `createdBy`, `updatedBy` and, with `trash`, `deletedAt`. */
  table: PgTable
  /** The module's own handle accessor (`db` from its `server/data.ts`, a `ModuleData`'s `db`): every query runs as the module. */
  handle: ModuleData['db']
}

/** The generated service of one record entity. */
export interface RecordService {
  list: (ctx: ServiceContext, query: unknown) => Promise<RecordPage>
  get: (ctx: ServiceContext, id: string) => Promise<RecordRow>
  create: (ctx: ServiceContext, input: unknown) => Promise<RecordRow>
  /** Update by patch: only the fields sent change. */
  update: (ctx: ServiceContext, id: string, patch: unknown) => Promise<RecordRow>
  /** Delete: to the trash (sets `deletedAt`) when the entity says `trash`, the row removed otherwise. */
  remove: (ctx: ServiceContext, id: string) => Promise<void>
}

/** One registered entity: its declaration and its generated service. */
interface RegisteredEntity {
  entity: EntityDeclaration
  service: RecordService
}

const registered = new Map<string, RegisteredEntity>()

/** The registry key of an entity: `<module>/<name>`. */
const keyOf = (entity: Pick<EntityDeclaration, 'module' | 'name'>): string => `${entity.module}/${entity.name}`

/**
 * Registers one record entity's generated service, made from its declaration: the routes (`entityRoutes`) and the
 * dispatchers below serve it. Throws for a field that plans a child table, a row condition the kernel does not
 * know, or an entity registered already.
 */
export function registerEntityService(entity: EntityDeclaration, service: RecordService): void {
  const key = keyOf(entity)
  if (registered.has(key)) throw new Error(`Entity "${key}" is registered already`)
  for (const field of allFields(entity.fields)) {
    const type = fieldType(field as unknown as FieldDescriptor)
    const nested = type.nested?.(field as unknown as FieldDescriptor)
    if (nested && nested.table === 'child') throw new Error(`Entity "${key}", field "${field.name}": a field with a child table (a repeater) is not served by the generated record service yet`)
    if (!nested && type.joins?.(field as unknown as FieldDescriptor)) throw new Error(`Entity "${key}", field "${field.name}": a join table is not served by the generated record service yet`)
  }
  for (const condition of entity.conditions ?? []) {
    if (!ROW_CONDITIONS.has(condition)) throw new Error(`Entity "${key}": unknown row condition "${condition}" (known: ${[...ROW_CONDITIONS.keys()].join(', ')})`)
  }
  registerEntityEvents(entity)
  registered.set(key, { entity, service })
}

/** Forgets every registered entity and its generated events (the catalog loads again). */
export function unregisterEntityServices(): void {
  unregisterEntityEvents()
  registered.clear()
}

/** Every registered entity, in registration order. */
export function registeredEntities(): readonly EntityDeclaration[] {
  return [...registered.values()].map(entry => entry.entity)
}

/** The generated service of one registered entity, or null. */
export function entityServiceOf(module: string, name: string): RecordService | null {
  return registered.get(`${module}/${name}`)?.service ?? null
}

/** The path of one entity's collection route, under `/api`: the declaration's `routes.path` or `<module>/<entity>`. */
export function entityPathOf(entity: EntityDeclaration): string {
  return (entity.routes?.path ?? `${entity.module}/${entity.name}`).replace(/^\/+/, '').replace(/\/+$/, '')
}

/** Every leaf field of `fields` with its dotted path: groups (nested in the same table) flatten into it. */
function* leafFields(fields: readonly { name: string, kind: string, label: string, fields?: unknown }[], prefix: string[] = []): Generator<{ field: { name: string, kind: string, label: string } & Record<string, unknown>, path: string }> {
  for (const field of fields) {
    const nested = fieldType(field as unknown as FieldDescriptor).nested?.(field as unknown as FieldDescriptor)
    if (nested?.table === 'same') yield* leafFields(nested.fields as never, [...prefix, field.name])
    else yield { field: field as never, path: [...prefix, field.name].join('.') }
  }
}

/**
 * The descriptor of one entity (RS5e), served at `GET /api/<module>/<entity>/descriptor`: what the generated admin
 * views build themselves from. The list's columns are the scalar leaf fields (groups flatten to dotted paths), its
 * filters the filterable ones, and `search` whether a top-level field's kind asks for it (as the service's
 * `searchSql` reads it).
 */
export function entityDescriptorOf(entity: EntityDeclaration): EntityDescriptor {
  const columns: EntityListColumn[] = []
  const filters: EntityListFilter[] = []
  const sorts: string[] = []
  for (const { field, path } of leafFields(entity.fields as never)) {
    // A `refersTo` field holds the referred row's id in its `<name>_id` column, which the service neither lists nor filters on.
    if ((field as { refersTo?: string }).refersTo) continue
    const label = (field as { label: string }).label
    const kind = (field as { kind: string }).kind as EntityListColumn['kind']
    if (fieldType(field as unknown as FieldDescriptor).scalar) columns.push({ path, label, kind })
    const filter = serverFieldType(field as unknown as FieldDescriptor).filter?.(field as unknown as FieldDescriptor)
    if (filter) {
      filters.push({
        path,
        label,
        kind,
        type: filter.type,
        ...(kind === 'select' ? { options: (field as unknown as { options: readonly { label: string, value: string }[] }).options } : {})
      })
      sorts.push(path)
    }
  }
  const search = entity.fields.some((field) => {
    if ((field as { search?: unknown }).search === false || (field as { refersTo?: string }).refersTo) return false
    return serverFieldType(field as unknown as FieldDescriptor).filter?.(field as unknown as FieldDescriptor)?.type === 'text'
  })
  return {
    module: entity.module,
    name: entity.name,
    path: `/api/${entityPathOf(entity)}`,
    labels: { singular: entity.label.singular, plural: entity.label.plural },
    fields: entity.fields as unknown as readonly FieldDescriptor[],
    list: { columns, search, filters, sorts: [...sorts, 'createdAt', 'updatedAt', 'id'] },
    trash: entity.trash === true,
    permissions: entityActionNames(entity)
  }
}

/** Every field of `fields`, and of their groups (whose nested fields sit under `fields`). */
function* allFields(fields: readonly { name: string, fields?: unknown }[]): Generator<{ name: string } & Record<string, unknown>> {
  for (const field of fields) {
    yield field as never
    const nested = (field as { fields?: unknown }).fields
    if (Array.isArray(nested)) yield* allFields(nested as never)
  }
}

// ─── the service ──────────────────────────────────────────────────────────────────────────────────────

/** The columns of a record's main table the service needs by name. */
interface RecordColumns {
  id: PgColumn
  createdAt: PgColumn
  /** Null when the table has none (RS5i: the first hand-written entities' tables carry no update time or maker). */
  updatedAt: PgColumn | null
  createdBy: PgColumn | null
  updatedBy: PgColumn | null
  deletedAt: PgColumn | null
}

function recordColumns(table: PgTable, trash: boolean): RecordColumns {
  const columns = getTableColumns(table) as Record<string, PgColumn>
  const required: Record<string, PgColumn | undefined> = { id: columns.id, createdAt: columns.createdAt }
  for (const [name, column] of Object.entries(required)) {
    if (!column) throw new Error(`Table "${getTableName(table)}" has no "${name}" column: a record entity's main table carries an id and its creation time`)
  }
  if (trash && !columns.deletedAt) throw new Error(`Table "${getTableName(table)}" has no "deletedAt" column: an entity with \`trash\` keeps its trashed rows`)
  return {
    id: required.id!,
    createdAt: required.createdAt!,
    updatedAt: columns.updatedAt ?? null,
    createdBy: columns.createdBy ?? null,
    updatedBy: columns.updatedBy ?? null,
    deletedAt: trash ? columns.deletedAt ?? null : null
  }
}

/** The row conditions the generated service knows, by the name a declaration lists (`conditions`). */
const ROW_CONDITIONS = new Set(['own'])

/**
 * The SQL of one of the entity's row conditions for `actor` on `action` (RS2b's `conditionOf`, automatic for generated
 * entities): `own` leaves only the rows the actor owns — those whose account field (`refersTo: 'accounts'`, else
 * `createdBy`) is the actor's — when their grant's `entries` condition on the action is `own`. Applied to every query
 * the service makes.
 */
function rowConditionSql(entity: EntityDeclaration, columns: RecordColumns, table: PgTable, condition: string, actor: ServiceContext['actor'], action: string): SQL | undefined {
  if (condition !== 'own') return undefined
  const grant: Grant | null = conditionOf(actor, action)
  if (grant?.entries !== 'own' || !actor?.id) return undefined
  const accountField = [...allFields(entity.fields)].find(field => (field as { refersTo?: string }).refersTo === 'accounts')
  const column = accountField ? columnOf(table, entity, accountField.name, 'id') : columns.createdBy
  return column ? eq(column, actor.id) : undefined
}

/** The Drizzle column of a field (`suffix` appended to its column name). */
function columnOf(table: PgTable, entity: EntityDeclaration, field: string, suffix?: string): PgColumn {
  const name = columnName(field) + (suffix ? `_${suffix}` : '')
  const found = (getTableColumns(table) as Record<string, PgColumn>)[propertyName(name)]
  if (!found) throw new Error(`Column "${name}" is missing on table "${getTableName(table)}" of entity "${entity.module}.${entity.name}"`)
  return found
}

/** The `fields` condition of the actor's grant on `action` (decision 0010 point 18), per top-level field. */
function fieldRulesOf(actor: ServiceContext['actor'], action: string): Record<string, 'read' | 'hidden'> {
  return conditionOf(actor, action)?.fields ?? {}
}

/** The column and filter type of a dotted field path on the entity's main table, or null. */
function filterTarget(entity: EntityDeclaration, table: PgTable, path: string): { column: PgColumn, type: FilterValueType } | null {
  const segments = path.split('.')
  let level = entity.fields as readonly { name: string, kind: string, fields?: unknown }[]
  const prefix: string[] = []
  for (const [index, segment] of segments.entries()) {
    const field = level.find(candidate => candidate.name === segment)
    if (!field) return null
    const last = index === segments.length - 1
    const nested = fieldType(field as unknown as FieldDescriptor).nested?.(field as FieldDescriptor)
    if (nested?.table === 'same' && !last) {
      prefix.push(field.name)
      level = nested.fields as never
      continue
    }
    if (!last) return null
    const found = serverFieldType(field as unknown as FieldDescriptor).filter?.(field as FieldDescriptor)
    if (!found) return null
    const name = columnName(...prefix, field.name) + (found.suffix ? `_${found.suffix}` : '')
    const column = (getTableColumns(table) as Record<string, PgColumn>)[propertyName(name)]
    return column ? { column, type: found.type } : null
  }
  return null
}

const OPERATORS: Record<FilterValueType, readonly string[]> = {
  text: ['eq', 'ne', 'in', 'nin', 'contains', 'exists', 'gt', 'gte', 'lt', 'lte'],
  number: ['eq', 'ne', 'in', 'nin', 'gt', 'gte', 'lt', 'lte', 'exists'],
  boolean: ['eq', 'ne', 'exists'],
  date: ['eq', 'ne', 'in', 'nin', 'gt', 'gte', 'lt', 'lte', 'exists'],
  datetime: ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'exists'],
  uuid: ['eq', 'ne', 'in', 'nin', 'exists']
}

/** Checks and converts one comparison value; an issue message (and its key) when it does not fit. */
function convertValue(type: FilterValueType, raw: unknown): { ok: true, value: unknown } | { ok: false, message: string, key: string } {
  switch (type) {
    case 'text':
      return typeof raw === 'string' && raw.length <= 500 ? { ok: true, value: raw } : { ok: false, message: 'Expected a string', key: 'entries.errors.expectedString' }
    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw) ? { ok: true, value: raw } : { ok: false, message: 'Expected a number', key: 'common.errors.expectedNumber' }
    case 'boolean':
      return typeof raw === 'boolean' ? { ok: true, value: raw } : { ok: false, message: 'Expected true or false', key: 'common.errors.expectedBoolean' }
    case 'date':
      return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw)) ? { ok: true, value: raw } : { ok: false, message: 'Expected a date (YYYY-MM-DD)', key: 'entries.errors.expectedDate' }
    case 'datetime': {
      const date = typeof raw === 'string' ? new Date(raw) : null
      return date && !Number.isNaN(date.getTime()) ? { ok: true, value: date } : { ok: false, message: 'Expected an ISO date-time', key: 'entries.errors.expectedDateTime' }
    }
    case 'uuid': {
      const id = typeof raw === 'string' ? normalizeUuid(raw) : null
      return id ? { ok: true, value: id } : { ok: false, message: 'Expected an id', key: 'entries.errors.expectedId' }
    }
  }
}

/** Builds the `where` condition of a record list. Throws VALIDATION listing every bad path, operator or value. */
function whereSql(entity: EntityDeclaration, table: PgTable, where: Record<string, Record<string, unknown>> | undefined): SQL | undefined {
  if (!where) return undefined
  const conditions: SQL[] = []
  const issues: ValidationIssue[] = []
  for (const [path, ops] of Object.entries(where)) {
    const target = filterTarget(entity, table, path)
    if (!target) {
      issues.push({ path: `where.${path}`, message: `"${path}" is not a filterable field of ${entity.module}.${entity.name}` })
      continue
    }
    for (const [op, raw] of Object.entries(ops)) {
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
      const value = convertValue(target.type, raw)
      if (!value.ok) {
        issues.push({ path: at, message: value.message, key: value.key })
        continue
      }
      const column = target.column
      const comparison = value.value as never
      switch (op) {
        case 'eq': conditions.push(eq(column, comparison))
          break
        case 'ne': conditions.push(ne(column, comparison))
          break
        case 'contains': conditions.push(ilike(column, likePattern(String(value.value))))
          break
        case 'gt': conditions.push(gt(column, comparison))
          break
        case 'gte': conditions.push(gte(column, comparison))
          break
        case 'lt': conditions.push(lt(column, comparison))
          break
        case 'lte': conditions.push(lte(column, comparison))
          break
        case 'in': conditions.push(inArrayOf(column, value.value))
          break
        case 'nin': conditions.push(notInArrayOf(column, value.value))
          break
      }
    }
  }
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)
  return and(...conditions)
}

const inArrayOf = (column: PgColumn, raw: unknown): SQL => {
  const list = (Array.isArray(raw) ? raw : [raw]).filter(value => value !== null && value !== undefined)
  return list.length ? inArray(column, list as never) : sql`false`
}
const notInArrayOf = (column: PgColumn, raw: unknown): SQL => {
  const list = (Array.isArray(raw) ? raw : [raw]).filter(value => value !== null && value !== undefined)
  return list.length ? notInArray(column, list as never) : sql`true`
}

/** The top-level fields whose kind asks for search (their filter is text), as columns. */
function searchableColumns(entity: EntityDeclaration, table: PgTable): PgColumn[] {
  return entity.fields.flatMap((field) => {
    if ((field as { search?: unknown }).search === false) return []
    const found = serverFieldType(field as unknown as FieldDescriptor).filter?.(field as unknown as FieldDescriptor)
    if (found?.type !== 'text') return []
    const column = (getTableColumns(table) as Record<string, PgColumn>)[propertyName(columnName(field.name))]
    return column ? [column] : []
  })
}

/** The `search` condition: ILIKE over every field whose kind asks for it. */
function searchSql(entity: EntityDeclaration, table: PgTable, search: string | undefined): SQL | undefined {
  if (!search) return undefined
  const columns = searchableColumns(entity, table)
  if (!columns.length) return undefined
  return or(...columns.map(column => ilike(column, likePattern(search))))
}

/** The sort of a record list: a field path with `-` for descending (default `-createdAt`), then `id` ascending. */
function orderSql(entity: EntityDeclaration, columns: RecordColumns, table: PgTable, sort: string | undefined): { order: SQL[], column: PgColumn, descending: boolean } {
  const parsed = sort ?? '-createdAt'
  const descending = parsed.startsWith('-')
  const path = descending ? parsed.slice(1) : parsed
  const target = path === 'createdAt'
    ? { column: columns.createdAt }
    : path === 'updatedAt'
      ? columns.updatedAt ? { column: columns.updatedAt } : null
      : path === 'id'
        ? { column: columns.id }
        : filterTarget(entity, table, path)
  if (!target) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'sort', message: `"${path}" is not a sortable field of ${entity.module}.${entity.name}` }])
  const direction = descending ? desc : asc
  return { order: [direction(target.column), asc(columns.id)], column: target.column, descending }
}

/** The keyset condition for the page after `after` (the base64url JSON of the last row's [sort value, id]). */
function afterSql(sort: { column: PgColumn, descending: boolean }, columns: RecordColumns, after: string | undefined): SQL | undefined {
  if (!after) return undefined
  let cursor: unknown
  try {
    cursor = JSON.parse(Buffer.from(after, 'base64url').toString('utf8')) as unknown
  } catch {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'after', message: '`after` must be a cursor the list gave as `next`', key: 'common.errors.invalidInput' }])
  }
  if (!Array.isArray(cursor) || cursor.length !== 2 || typeof cursor[1] !== 'string') {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'after', message: '`after` must be a cursor the list gave as `next`', key: 'common.errors.invalidInput' }])
  }
  const [rawValue, rawId] = cursor as [unknown, string]
  const raw = rawValue
  const value = raw instanceof Date ? raw : typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(raw) ? new Date(raw) : raw
  const id = normalizeUuid(rawId)
  if (!id) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'after', message: '`after` must be a cursor the list gave as `next`', key: 'common.errors.invalidInput' }])
  return or(
    sort.descending ? lt(sort.column, value as never) : gt(sort.column, value as never),
    and(eq(sort.column, value as never), gt(columns.id, id))
  )
}

/** The cursor of a row: base64url JSON of its [sort value, id]. */
const cursorOf = (sortValue: unknown, id: string): string =>
  Buffer.from(JSON.stringify([sortValue instanceof Date ? sortValue.toISOString() : sortValue, id]), 'utf8').toString('base64url')

/**
 * The row's `data` from its columns (the field kinds' `fromColumns`, groups recursing in the same table), the fields in
 * declaration order, a `refersTo` field's id from its `<name>_id` column. RS5d: the instance's export writes each entity
 * from its declaration through this, so the export's files hold what the declaration says, in its order.
 */
export function entityDataOf(entity: EntityDeclaration, row: Row): Data {
  return recordData(entity, row)
}

/** The row's `data` from its columns (the field kinds' `fromColumns`, groups recursing in the same table). */
function recordData(entity: EntityDeclaration, row: Row): Data {
  const read = (fields: readonly { name: string, kind: string, refersTo?: string, fields?: unknown }[], source: Row, prefix: string[]): Data => {
    const data: Data = {}
    for (const field of fields) {
      const nested = fieldType(field as unknown as FieldDescriptor).nested?.(field as unknown as FieldDescriptor)
      if (nested?.table === 'same') {
        data[field.name] = read(nested.fields as never, source, [...prefix, field.name])
        continue
      }
      const access = { prop: (suffix?: string) => propertyName(columnName(...prefix, field.name) + (suffix ? `_${suffix}` : '')) }
      // A `refersTo` field holds the referred row's id in its `<name>_id` column (RS5a's plan).
      if (field.refersTo) {
        data[field.name] = source[access.prop('id')] ?? null
        continue
      }
      const fromColumns = serverFieldType(field as unknown as FieldDescriptor).fromColumns
      data[field.name] = fromColumns ? fromColumns(field as unknown as FieldDescriptor, source, access) : source[access.prop()] ?? null
    }
    return data
  }
  return read(entity.fields as never, row, [])
}

/**
 * The column values of a record's `data`: as the field kinds map them, with a `refersTo` field's value in its
 * `<name>_id` column. RS5d: the import of an instance's export reads each entity's file back through this.
 */
export function entityColumnsOf(entity: EntityDeclaration, data: Data): Row {
  return toRecordColumns(entity, data)
}

/** The column values of a record's `data`: as the field kinds map them, with a `refersTo` field's value in its `<name>_id` column. */
function toRecordColumns(entity: EntityDeclaration, data: Data): Row {
  const row = toColumns(entity.fields as never, data)
  const fix = (fields: readonly { name: string, refersTo?: string, fields?: unknown }[], source: Data | null | undefined, prefix: string[]) => {
    for (const field of fields) {
      const nested = (field as { fields?: unknown }).fields
      if (Array.isArray(nested)) {
        fix(nested as never, source?.[field.name] as Data | undefined, [...prefix, field.name])
        continue
      }
      if (field.refersTo) {
        row[propertyName(columnName(...prefix, field.name) + '_id')] = source?.[field.name] ?? null
        row[propertyName(columnName(...prefix, field.name))] = undefined
      }
    }
  }
  fix(entity.fields as never, data, [])
  return row
}

/** The row as the API sees it, with the fields the actor's grant hides left out (decision 0010 point 18). */
function recordRow(entity: EntityDeclaration, columns: RecordColumns, row: Row, rules: Record<string, 'read' | 'hidden'>): RecordRow {
  const stored = recordData(entity, row)
  const hidden = new Set(Object.entries(rules).filter(([, rule]) => rule === 'hidden').map(([field]) => field))
  const data = Object.fromEntries(Object.entries(stored).filter(([field]) => !hidden.has(field)))
  return {
    id: String(row.id),
    data,
    meta: {
      createdAt: new Date(row.createdAt as Date),
      updatedAt: row.updatedAt ? new Date(row.updatedAt as Date) : null,
      createdBy: (row.createdBy as string | null) ?? null,
      updatedBy: (row.updatedBy as string | null) ?? null,
      deletedAt: columns.deletedAt ? ((row.deletedAt as Date | null) ?? null) : null
    }
  }
}

/** The conditions every query carries: the declaration's row conditions and, with `trash`, the trash mark. */
function baseConditions(entity: EntityDeclaration, columns: RecordColumns, table: PgTable, actor: ServiceContext['actor'], action: string, trashed: 'no' | 'only' | 'all'): (SQL | undefined)[] {
  const conditions = (entity.conditions ?? []).map(condition => rowConditionSql(entity, columns, table, condition, actor, action))
  if (columns.deletedAt) {
    if (trashed === 'no') conditions.push(isNull(columns.deletedAt))
    if (trashed === 'only') conditions.push(isNotNull(columns.deletedAt))
  }
  return conditions
}

const DataInput = z.object({ data: z.record(z.string(), z.unknown()) })

/**
 * The generated service of one record entity, made from its declaration and run on the module's own handle.
 * Every method checks its permission first (`<module>.<entity>.<verb>`), then applies the row conditions to
 * everything it reads and writes.
 */
export function recordService(entity: EntityDeclaration, options: RecordServiceOptions): RecordService {
  if (entity.behaviour !== 'record') throw new Error(`Entity "${entity.module}.${entity.name}": the generated record service serves record entities (behaviour "record")`)
  const table = options.table
  const columns = recordColumns(table, entity.trash === true)
  const handle = options.handle
  const names = entityActionNames(entity)
  const schema = (mode: 'publish' | 'patch') => buildEntrySchema({ fields: entity.fields as never }, mode)
  // The personal-data index (RS5g): a record entity's personal values are keyed under `<module>.<name>`.
  const entityKey = `${entity.module}.${entity.name}`
  const hasPersonal = [...allFields(entity.fields as never)].some(field => (field as { personal?: unknown }).personal !== undefined)
  /** The entity's personal values of `data` as index inputs. */
  const personalRowsOf = (data: Data) => collectPersonalRows(entity.fields as never, data as Record<string, unknown>)

  /** Validates the data with the field kinds' schemas; VALIDATION with the issues under `data` otherwise. */
  const parseData = (mode: 'publish' | 'patch', raw: unknown): Data => {
    const parsed = schema(mode).safeParse(raw)
    if (!parsed.success) throw validation(INVALID_INPUT, 'Invalid input', underData(parsed.error))
    return parsed.data as Data
  }

  /** Checks the verb's permission and gives its action (for the row conditions and the field rules). */
  const check = (ctx: ServiceContext, verb: EntityVerb): string => {
    const action = names[verb]
    assertCan(ctx.actor, action as never)
    return action
  }

  /** The field rules of the actor's grant on `action`: a hidden field is refused when sent, a read-only one when changed. */
  const refuseLockedFields = (rules: Record<string, 'read' | 'hidden'>, input: Data, stored: Data | null): void => {
    const issues: ValidationIssue[] = []
    for (const [field, rule] of Object.entries(rules)) {
      if (rule === 'hidden' && input[field] !== undefined) {
        issues.push({ path: `data.${field}`, message: `"${field}" is hidden for your role`, key: 'entries.errors.fieldHidden' })
      } else if (rule === 'read' && input[field] !== undefined && JSON.stringify(input[field]) !== JSON.stringify(stored?.[field] ?? null)) {
        issues.push({ path: `data.${field}`, message: `"${field}" is read-only for your role`, key: 'entries.errors.fieldReadOnly' })
      }
    }
    if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)
  }

  const findRow = async (ctx: ServiceContext, id: string, action: string): Promise<Row> => {
    const key = normalizeUuid(id)
    if (!key) throw notFound({ key: 'entries.errors.notFound', params: { item: entity.label.singular } }, `${entity.label.singular} not found`)
    const rows = await handle(ctx).select().from(table).where(and(eq(columns.id, key), ...baseConditions(entity, columns, table, ctx.actor, action, 'no'))) as Row[]
    if (!rows[0]) throw notFound({ key: 'entries.errors.notFound', params: { item: entity.label.singular } }, `${entity.label.singular} not found`)
    return rows[0]
  }

  const service: RecordService = {
    async list(ctx, query) {
      const action = check(ctx, 'read')
      const parsed = parseInput(RecordListQuery, query)
      const rules = fieldRulesOf(ctx.actor, action)
      const sort = orderSql(entity, columns, table, parsed.sort)
      const conditions = [
        whereSql(entity, table, parsed.where),
        searchSql(entity, table, parsed.search),
        afterSql(sort, columns, parsed.after),
        ...baseConditions(entity, columns, table, ctx.actor, action, parsed.trashed)
      ]
      const rows = await handle(ctx).select().from(table).where(and(...conditions)).orderBy(...sort.order).limit(parsed.limit + 1) as Row[]
      const page = rows.slice(0, parsed.limit)
      const last = page[page.length - 1]
      return {
        items: page.map(row => recordRow(entity, columns, row, rules)),
        ...(rows.length > parsed.limit && last ? { next: cursorOf(last[propertyName(sort.column.name)], String(last.id)) } : {})
      }
    },

    async get(ctx, id) {
      const action = check(ctx, 'read')
      const row = await findRow(ctx, id, action)
      return recordRow(entity, columns, row, fieldRulesOf(ctx.actor, action))
    },

    async create(ctx, input) {
      const action = check(ctx, 'create')
      const { data: raw } = parseInput(DataInput, input)
      const rules = fieldRulesOf(ctx.actor, action)
      refuseLockedFields(rules, raw, null)
      const data = parseData('publish', raw)
      return inTransaction(ctx, async (inTx) => {
        const tx = handle(inTx)
        const actorId = ctx.actor?.id ?? null
        const values: Row = { ...toRecordColumns(entity, data) }
        if (columns.createdBy) values.createdBy = actorId
        if (columns.updatedBy) values.updatedBy = actorId
        const [saved] = await tx.insert(table).values(values as never).returning() as Row[]
        for (const saveCheck of entity.checks ?? []) await saveCheck(ctx, tx, entity.name, null, data)
        // RS5c: the entity's event, in the write's transaction, with its audit line recorded by the bus.
        await emitEvents(inTx, [{ name: entityEventName(entity, 'created'), subject: entityEventSubject(entity, String(saved!.id)), data }])
        // The personal-data index (RS5g): the row's personal values, in this transaction.
        await writePersonalData(tx, ctx.vault, { entity: entityKey, id: String(saved!.id) }, 'latest', personalRowsOf(data))
        return recordRow(entity, columns, saved!, rules)
      })
    },

    async update(ctx, id, patch) {
      const action = check(ctx, 'update')
      const { data: raw } = parseInput(DataInput, patch)
      const key = normalizeUuid(id)
      if (!key) throw notFound({ key: 'entries.errors.notFound', params: { item: entity.label.singular } }, `${entity.label.singular} not found`)
      const rules = fieldRulesOf(ctx.actor, action)
      return inTransaction(ctx, async (inTx) => {
        const tx = handle(inTx)
        const rows = await tx.select().from(table).where(and(eq(columns.id, key), ...baseConditions(entity, columns, table, ctx.actor, action, 'no'))) as Row[]
        const stored = rows[0]
        if (!stored) throw notFound({ key: 'entries.errors.notFound', params: { item: entity.label.singular } }, `${entity.label.singular} not found`)
        const current = recordData(entity, stored)
        refuseLockedFields(rules, raw, current)
        // Patch: only the fields sent change; the merged data must satisfy the fields' schemas.
        const data = parseData('publish', mergePatch(current, raw))
        const changes: Row = { ...toRecordColumns(entity, data) }
        if (columns.updatedBy) changes.updatedBy = ctx.actor?.id ?? null
        await tx.update(table).set(changes as never).where(eq(columns.id, key))
        for (const saveCheck of entity.checks ?? []) await saveCheck(ctx, tx, entity.name, key, data)
        // The personal-data index (RS5g): the row's personal values, in this transaction.
        await writePersonalData(tx, ctx.vault, { entity: entityKey, id: String(key) }, 'latest', personalRowsOf(data))
        const [saved] = await tx.select().from(table).where(eq(columns.id, key)) as Row[]
        // RS5c: the entity's event, in the write's transaction, with its audit line recorded by the bus.
        await emitEvents(inTx, [{ name: entityEventName(entity, 'updated'), subject: entityEventSubject(entity, key), data }])
        return recordRow(entity, columns, saved!, rules)
      })
    },

    async remove(ctx, id) {
      const action = check(ctx, 'delete')
      const key = normalizeUuid(id)
      if (!key) throw notFound({ key: 'entries.errors.notFound', params: { item: entity.label.singular } }, `${entity.label.singular} not found`)
      await inTransaction(ctx, async (inTx) => {
        const tx = handle(inTx)
        const conditions = and(eq(columns.id, key), ...baseConditions(entity, columns, table, ctx.actor, action, 'all'))
        const rows = await tx.select().from(table).where(conditions) as Row[]
        const stored = rows[0]
        if (!stored) throw notFound({ key: 'entries.errors.notFound', params: { item: entity.label.singular } }, `${entity.label.singular} not found`)
        if (columns.deletedAt) {
          await tx.update(table).set({ deletedAt: new Date() } as never).where(eq(columns.id, key))
        } else {
          await tx.delete(table).where(eq(columns.id, key))
        }
        // RS5c: the entity's event about the row as it was, in the write's transaction, with its audit line.
        await emitEvents(inTx, [{ name: entityEventName(entity, 'deleted'), subject: entityEventSubject(entity, key), data: recordData(entity, stored) }])
        // The personal-data index (RS5g): a row deleted forever leaves no personal value behind. Trashing keeps its rows.
        if (!columns.deletedAt) await deletePersonalData(tx, entityKey, String(key))
      })
    }
  }

  // The personal-data index (RS5g): this entity's part answers look-up and erasure for the rows it holds, read and
  // erased through the module's own handle, so privacy names no module.
  if (hasPersonal) {
    registerPersonalDataPart(entityKey, {
      find: async (ctx, vault, rows) => {
        const mine = rows.filter(row => row.entity === entityKey)
        if (!mine.length) return []
        const hashes = new Set(mine.map(row => row.hash))
        const records: { entity: string, id: string, fieldPath: string, kind: string, value: string }[] = []
        const asModule = handle(ctx)
        for (const row of mine) {
          const found = await asModule.select().from(table).where(eq(columns.id, row.id as never)) as Row[]
          if (!found[0]) continue
          for (const input of personalRowsOf(recordData(entity, found[0]))) {
            if (hashes.has(personalDataHash(vault, input.kind, input.value))) {
              records.push({ entity: entityKey, id: row.id, fieldPath: input.fieldPath, kind: input.kind, value: input.value })
            }
          }
        }
        return records
      },
      erase: async (ctx, vault, rows) => {
        const mine = rows.filter(row => row.entity === entityKey)
        if (!mine.length) return 0
        const hashes = new Set(mine.map(row => row.hash))
        const asModule = handle(ctx)
        let erased = 0
        for (const row of mine) {
          const found = await asModule.select().from(table).where(eq(columns.id, row.id as never)) as Row[]
          if (!found[0]) continue
          const data = recordData(entity, found[0])
          const scrubbed = scrubPersonalValues(entity.fields as never, data as Record<string, unknown>, (kind, value) => hashes.has(personalDataHash(vault, kind, value)))
          if (!scrubbed) continue
          await asModule.update(table).set({ ...toRecordColumns(entity, data), updatedAt: new Date() } as never).where(eq(columns.id, row.id as never))
          // The index is rewritten in the same transaction, so the scrubbed values leave no stale row.
          await writePersonalData(asModule, vault, { entity: entityKey, id: row.id }, 'latest', personalRowsOf(data))
          erased++
        }
        return erased
      }
    })
  }

  return service
}

// ─── the dispatchers, as `@shadestack/core/services` exports them ────────────────────────────────────

const serviceOf = (module: string, entity: string): RegisteredEntity => {
  const found = registered.get(`${module}/${entity}`)
  if (!found) throw notFound({ key: 'entries.errors.notFound', params: { item: `${module}.${entity}` } }, `Entity "${module}.${entity}" is not registered`)
  return found
}

/** Lists the records of a registered entity (`GET /api/<module>/<entity>`). Permission: `<module>.<entity>.read`. */
export async function listEntityRecords(ctx: ServiceContext, module: string, entity: string, query: unknown): Promise<RecordPage> {
  return serviceOf(module, entity).service.list(ctx, query)
}

/** One record of a registered entity (`GET /api/<module>/<entity>/:id`). Permission: read. NOT_FOUND. */
export async function getEntityRecord(ctx: ServiceContext, module: string, entity: string, id: string): Promise<RecordRow> {
  return serviceOf(module, entity).service.get(ctx, id)
}

/** Creates a record of a registered entity (`POST /api/<module>/<entity>`). Permission: create. */
export async function createEntityRecord(ctx: ServiceContext, module: string, entity: string, input: unknown): Promise<RecordRow> {
  return serviceOf(module, entity).service.create(ctx, input)
}

/** Patches a record of a registered entity (`PATCH /api/<module>/<entity>/:id`): only the fields sent change. Permission: update. */
export async function patchEntityRecord(ctx: ServiceContext, module: string, entity: string, id: string, patch: unknown): Promise<RecordRow> {
  return serviceOf(module, entity).service.update(ctx, id, patch)
}

/** Deletes a record of a registered entity (`DELETE /api/<module>/<entity>/:id`), to the trash where it says so. Permission: delete. */
export async function deleteEntityRecord(ctx: ServiceContext, module: string, entity: string, id: string): Promise<void> {
  return serviceOf(module, entity).service.remove(ctx, id)
}

/**
 * The descriptor of a registered entity (`GET /api/<module>/<entity>/descriptor`, RS5e): what the generated admin
 * list and form views build themselves from. Permission: read.
 */
export async function descriptorEntityRecord(ctx: ServiceContext, module: string, entity: string): Promise<EntityDescriptor> {
  const found = serviceOf(module, entity)
  assertCan(ctx.actor, entityActionNames(found.entity).read as never)
  return entityDescriptorOf(found.entity)
}
