import type { FieldDescriptor } from '../../../fields'
import type { CollectionConfig } from './define'
import { childTableName, columnName, MAX_IDENTIFIER_LENGTH, tableName, versionsTableName } from './naming'
import { fieldType, isTranslatable } from '../../../fields/shared'

/*
 * The generator works in two steps, both pure functions:
 *   1. planCollection(config)  → CollectionPlan  (what tables/columns must exist — testable data)
 *   2. renderDrizzleSchema()   → TypeScript source for shade/features/entries/server/collections.generated.sql.ts
 * drizzle-kit then diffs that schema against the database and writes the SQL migration.
 */

export type ColumnType
  = | { kind: 'text' }
    | { kind: 'integer' }
    | { kind: 'numeric', scale: number }
    | { kind: 'boolean' }
    | { kind: 'date' }
    | { kind: 'timestamptz' }
    | { kind: 'uuid' }
    | { kind: 'jsonb', tsType: 'RichTextValue' | 'BlockTree' | 'unknown' }

export interface ColumnPlan {
  /** snake_case column name, e.g. `seo_title`. */
  name: string
  /** Field path it stores, e.g. `['seo', 'title']`; empty for system columns. */
  fieldPath: string[]
  type: ColumnType
  notNull: boolean
  /** SQL default (raw), e.g. `false`, `now()`. */
  default?: string
  unique?: boolean
  index?: boolean
  /** `check (col in (...))` for select fields and link kinds. */
  allowedValues?: readonly string[]
  /** The `<link>_kind` column of a link field (rendered with `linkKindCheck`). */
  linkKind?: boolean
  references?: { table: string, column: 'id', onDelete: 'cascade' | 'set null' | 'restrict' }
  /** Stores text in the default language; other languages go to the table's `locales` table (decision 0015). */
  translatable?: boolean
}

export interface IndexPlan {
  name: string
  columns: string[]
  unique: boolean
}

export interface TablePlan {
  name: string
  /** Why the table exists. */
  role: 'main' | 'versions' | 'repeater' | 'join' | 'locales'
  /** Field path that produced a child table, e.g. `['items', 'children']`. */
  fieldPath: string[]
  columns: ColumnPlan[]
  /** Composite indexes (`indexes` in the config, `(parent_id, position)` for children). */
  indexes: IndexPlan[]
  /** Child tables (repeaters, join tables) whose `parent_id` references this table. */
  children: TablePlan[]
  /**
   * Text in the other languages (decision 0015): `<table>_locales` with `parent_id` (→ this row, cascade), `locale`
   * and the translatable columns, nullable. Only when this table has translatable columns.
   */
  locales?: TablePlan
}

export interface CollectionPlan {
  slug: string
  /** Singleton collections have an `integer` id that is always 1. */
  singleton: boolean
  main: TablePlan
  /** Present when `drafts` is not false: same data columns, plus version metadata, plus mirrored child tables. */
  versions: TablePlan | null
}

/** Core table versions reference (their author). */
const USERS_TABLE = 'users'

type Side = 'main' | 'versions'

interface PlanContext {
  side: Side
  drafts: boolean
  singleton: boolean
}

/**
 * Turns a collection definition into its table plan. The mapping (shade-docs: content/3.developers/2.collections.md):
 *
 * | Field | Storage |
 * | --- | --- |
 * | text, textarea, email, url, slug | `text` |
 * | number | `integer`, or `numeric(p, decimals)` when `decimals` is set |
 * | toggle | `boolean not null default false` |
 * | date | `date`, or `timestamptz` when `time` |
 * | select | `text` + check constraint on the option values |
 * | richtext | `jsonb` (document) |
 * | blocks | `jsonb not null default '[]'` (validated block tree) |
 * | image, file | `<name>_id uuid references media(id)` |
 * | relation | `<name>_id uuid references <target>(id)` |
 * | relation many | join table `<table>_<name>(parent_id → this on delete cascade, <target>_id → target, position)` |
 * | link | `<name>_kind text check (page,url)`, `<name>_page_id → pages`, `<name>_url`, `<name>_anchor`, `<name>_new_tab` |
 * | group | its fields as columns prefixed `<group>_` (recursively) |
 * | repeater | child table `<table>_<name>(id, parent_id → this on delete cascade, position, …item columns)` |
 *
 * System columns:
 * - main: `id uuid pk` (singleton: `id integer pk default 1 check (id = 1)`), `status entry_status not null
 *   default 'draft'` (only with drafts), `latest_version_id`, `published_version_id` (→ versions, set null),
 *   `published_at`, `created_at`, `updated_at`, `created_by`, `updated_by` (→ users, set null).
 * - versions: `id uuid pk`, `parent_id` (→ main, cascade), `version_note`, `version_author_id` (→ users),
 *   `version_created_at`, then the same data columns **without unique constraints or checks** (history repeats
 *   values, and must stay readable when options change). Repeater/join tables are mirrored under the versions
 *   table (`<versions>_<name>`).
 * - `notNull` only for `required` fields on the main side when drafts are off; drafts may be incomplete,
 *   so required-ness is enforced by `buildEntrySchema(…, 'publish')`, not by the database.
 * - Indexes: per-field `index`/`unique`, config `indexes`, `status` and `updated_at` on non-singleton main tables,
 *   `(parent_id, position)` on every child table, `(parent_id, version_created_at)` on versions.
 * - References to media, pages (links) and related entries: `on delete restrict` from main and child tables
 *   (the services report a CONFLICT before the database has to), `on delete set null` from versions tables
 *   (history must never block a delete). Parent references: `on delete cascade`.
 * - Child-table parent keys are named explicitly `<table>_parent_fk`; drizzle's default names exceed
 *   Postgres's 63-byte limit on nested tables (it would silently truncate them and drift on every migration).
 * Throws for names longer than MAX_IDENTIFIER_LENGTH.
 */
export function planCollection(collection: CollectionConfig): CollectionPlan {
  const drafts = collection.drafts !== false
  const singleton = collection.singleton === true
  const mainName = tableName(collection.slug)

  const main = buildTable(mainName, 'main', [], collection.fields, { side: 'main', drafts, singleton })
  main.columns.unshift(
    singleton
      ? { name: 'id', fieldPath: [], type: { kind: 'integer' }, notNull: true, default: '1' }
      : { name: 'id', fieldPath: [], type: { kind: 'uuid' }, notNull: true, default: 'gen_random_uuid()' }
  )
  if (drafts) {
    const versionsRef = { table: versionsTableName(collection.slug), column: 'id', onDelete: 'set null' } as const
    main.columns.push(
      { name: 'status', fieldPath: [], type: { kind: 'text' }, notNull: true, default: `'draft'`, allowedValues: ['draft', 'published'] },
      { name: 'latest_version_id', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: versionsRef },
      { name: 'published_version_id', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: versionsRef },
      { name: 'published_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: false }
    )
  }
  const usersRef = { table: USERS_TABLE, column: 'id', onDelete: 'set null' } as const
  main.columns.push(
    { name: 'created_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: true, default: 'now()' },
    { name: 'updated_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: true, default: 'now()' },
    { name: 'created_by', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: usersRef },
    { name: 'updated_by', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: usersRef }
  )

  // Config-level composite indexes, then the list screen's system indexes.
  for (const definition of collection.indexes ?? []) {
    const columns = definition.fields.map(field => columnOf(main, field))
    main.indexes.push({ name: `${mainName}_${columns.join('_')}_${definition.unique ? 'unique' : 'idx'}`, columns, unique: !!definition.unique })
  }
  if (!singleton) {
    if (drafts) main.indexes.push({ name: `${mainName}_status_idx`, columns: ['status'], unique: false })
    main.indexes.push({ name: `${mainName}_updated_at_idx`, columns: ['updated_at'], unique: false })
  }

  let versions: TablePlan | null = null
  if (drafts) {
    const name = versionsTableName(collection.slug)
    versions = buildTable(name, 'versions', [], collection.fields, { side: 'versions', drafts, singleton })
    versions.columns.unshift(
      { name: 'id', fieldPath: [], type: { kind: 'uuid' }, notNull: true, default: 'gen_random_uuid()' },
      { name: 'version_note', fieldPath: [], type: { kind: 'text' }, notNull: false },
      { name: 'version_author_id', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: usersRef },
      { name: 'version_created_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: true, default: 'now()' },
      {
        name: 'parent_id',
        fieldPath: [],
        type: singleton ? { kind: 'integer' } : { kind: 'uuid' },
        notNull: true,
        references: { table: mainName, column: 'id', onDelete: 'cascade' }
      }
    )
    versions.indexes.push({ name: indexName(`${name}_parent_idx`), columns: ['parent_id', 'version_created_at'], unique: false })
  }

  addLocaleTables(main, singleton)
  if (versions) addLocaleTables(versions, false)

  const plan: CollectionPlan = { slug: collection.slug, singleton, main, versions }
  assertIdentifierLengths(plan)
  return plan
}

/** Data columns and child tables of `fields`; system columns are added by the caller. */
function buildTable(name: string, role: TablePlan['role'], fieldPath: string[], fields: readonly FieldDescriptor[], context: PlanContext): TablePlan {
  const table: TablePlan = { name, role, fieldPath, columns: [], indexes: [], children: [] }
  addFields(table, fields, [], context)
  return table
}

/**
 * Adds the columns of `fields` (prefixed by `groupPath` for group members) to `table`, and their child tables.
 * `groupPath` is relative to the table; child tables record the full field path from the collection root.
 */
function addFields(table: TablePlan, fields: readonly FieldDescriptor[], groupPath: string[], context: PlanContext): void {
  const onMain = context.side === 'main'
  const restrict = onMain ? 'restrict' : 'set null'
  for (const field of fields) {
    const path = [...groupPath, field.name]
    const fieldPath = [...table.fieldPath, ...path]
    const name = columnName(...path)
    const notNull = !!field.required && !context.drafts && onMain
    const scalar = (type: ColumnType, extra: Partial<ColumnPlan> = {}): void => {
      const column: ColumnPlan = { name, fieldPath, type, notNull, ...extra }
      if (onMain && field.unique) column.unique = true
      if (onMain && field.index && !field.unique) {
        column.index = true
        table.indexes.push({ name: indexName(`${table.name}_${name}_idx`), columns: [name], unique: false })
      }
      table.columns.push(column)
    }

    const type = fieldType(field)
    const before = table.columns.length
    type.plan(field, {
      name,
      fieldPath,
      notNull,
      onMain,
      onDelete: restrict,
      scalar,
      column: column => table.columns.push(column),
      child: (role) => {
        const child: TablePlan = {
          name: childTableName(table.name, name),
          role,
          fieldPath,
          columns: childSystemColumns(table, context),
          indexes: [],
          children: []
        }
        child.indexes.push({ name: indexName(`${child.name}_parent_idx`), columns: ['parent_id', 'position'], unique: false })
        table.children.push(child)
        return child
      },
      fields: (target, nested, prefix) => addFields(target === 'this' ? table : target, nested, target === 'this' ? [...groupPath, ...prefix] : prefix, context),
      tableName
    })
    // Columns a field added to this table carry its translatability (groups and many relations add none of
    // their own: their members and join tables decide).
    if (!type.nested && !type.joins?.(field) && isTranslatable(field)) {
      for (const column of table.columns.slice(before)) column.translatable = true
    }
  }
}

/**
 * Adds a `<table>_locales` table to `table` and every repeater table below it that has translatable columns: id,
 * `parent_id` (cascade), `locale`, then those columns, all nullable (missing text falls back to the default
 * language). Unique per (row, language); a column that is unique on the main table is unique per language.
 * A blocks column holds the other language's block text there, by block id (`{ [blockId]: props }`).
 */
function addLocaleTables(table: TablePlan, singletonMain: boolean): void {
  const translatable = table.columns.filter(column => column.translatable)
  if (translatable.length) {
    const name = `${table.name}_locales`
    const locales: TablePlan = {
      name,
      role: 'locales',
      fieldPath: table.fieldPath,
      columns: [
        { name: 'id', fieldPath: [], type: { kind: 'uuid' }, notNull: true, default: 'gen_random_uuid()' },
        { name: 'parent_id', fieldPath: [], type: singletonMain ? { kind: 'integer' } : { kind: 'uuid' }, notNull: true, references: { table: table.name, column: 'id', onDelete: 'cascade' } },
        { name: 'locale', fieldPath: [], type: { kind: 'text' }, notNull: true },
        ...translatable.map((column): ColumnPlan => ({
          name: column.name,
          fieldPath: column.fieldPath,
          type: column.type.kind === 'jsonb' && column.type.tsType === 'BlockTree' ? { kind: 'jsonb', tsType: 'unknown' } : column.type,
          notNull: false,
          ...(column.references ? { references: column.references } : {})
        }))
      ],
      indexes: [{ name: indexName(`${name}_parent_locale_unique`), columns: ['parent_id', 'locale'], unique: true }],
      children: []
    }
    for (const column of translatable) {
      if (column.unique) locales.indexes.push({ name: indexName(`${name}_locale_${column.name}_unique`), columns: ['locale', column.name], unique: true })
    }
    table.locales = locales
  }
  for (const child of table.children) {
    if (child.role === 'repeater') addLocaleTables(child, false)
  }
}

/** `id`, `position` and `parent_id` (→ the parent table, cascade) of a repeater or join table. */
function childSystemColumns(parent: TablePlan, context: PlanContext): ColumnPlan[] {
  // Only a singleton's main table has an integer id; versions and child tables always use uuids.
  const parentIsSingletonMain = parent.role === 'main' && context.singleton
  return [
    { name: 'id', fieldPath: [], type: { kind: 'uuid' }, notNull: true, default: 'gen_random_uuid()' },
    { name: 'position', fieldPath: [], type: { kind: 'integer' }, notNull: true },
    {
      name: 'parent_id',
      fieldPath: [],
      type: parentIsSingletonMain ? { kind: 'integer' } : { kind: 'uuid' },
      notNull: true,
      references: { table: parent.name, column: 'id', onDelete: 'cascade' }
    }
  ]
}

function columnOf(table: TablePlan, field: string): string {
  const column = table.columns.find(c => c.fieldPath.length === 1 && c.fieldPath[0] === field)
  if (!column) throw new Error(`Index on unknown or non-scalar field "${field}" of table ${table.name}`)
  return column.name
}

/**
 * An index name that fits Postgres's identifier limit: as is when short enough, otherwise cut and ended with a hash
 * of the full name (stable, so the same model always gives the same name). Deep repeaters with translations make
 * long names (`commerce_products_versions_variants_locales_parent_locale_unique`).
 */
export function indexName(name: string): string {
  if (Buffer.byteLength(name) <= MAX_IDENTIFIER_LENGTH) return name
  // FNV-1a, 32 bits: enough to keep cut names apart within one table.
  let hash = 0x811c9dc5
  for (let index = 0; index < name.length; index++) {
    hash ^= name.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${name.slice(0, MAX_IDENTIFIER_LENGTH - 9)}_${hash.toString(16).padStart(8, '0')}`
}

/** Every table, column and constraint name must fit Postgres's identifier limit (63 bytes). */
function assertIdentifierLengths(plan: CollectionPlan): void {
  const tooLong: string[] = []
  const check = (name: string) => {
    if (Buffer.byteLength(name) > MAX_IDENTIFIER_LENGTH) tooLong.push(name)
  }
  const visit = (table: TablePlan) => {
    check(table.name)
    if (table.role === 'repeater' || table.role === 'join') check(`${table.name}_parent_fk`)
    for (const column of table.columns) {
      check(column.name)
      if (column.unique) check(`${table.name}_${column.name}_unique`)
      if (column.allowedValues) check(`${table.name}_${column.name}_check`)
    }
    for (const index of table.indexes) check(index.name)
    if (table.locales) {
      check(`${table.locales.name}_parent_fk`)
      visit(table.locales)
    }
    table.children.forEach(visit)
  }
  visit(plan.main)
  if (plan.versions) visit(plan.versions)
  if (tooLong.length) {
    throw new Error(`Collection "${plan.slug}": identifiers longer than ${MAX_IDENTIFIER_LENGTH} bytes: ${tooLong.join(', ')}. Use shorter slugs or field names.`)
  }
}
