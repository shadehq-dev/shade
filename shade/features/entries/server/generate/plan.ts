import type { FieldDescriptor } from '../../shared/fields'
import type { CollectionConfig } from '../../shared/define'
import { childTableName, columnName, MAX_IDENTIFIER_LENGTH, tableName, versionsTableName } from '../../shared/naming'

/*
 * The generator works in two steps, both pure functions:
 *   1. planCollection(config)  → CollectionPlan  (what tables/columns must exist — testable data)
 *   2. renderDrizzleSchema()   → TypeScript source for shade/features/entries/server/collections.generated.sql.ts
 * drizzle-kit then diffs that schema against the database and writes the SQL migration.
 */

export type ColumnType =
  | { kind: 'text' }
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
}

export interface IndexPlan {
  name: string
  columns: string[]
  unique: boolean
}

export interface TablePlan {
  name: string
  /** Why the table exists. */
  role: 'main' | 'versions' | 'repeater' | 'join'
  /** Field path that produced a child table, e.g. `['items', 'children']`. */
  fieldPath: string[]
  columns: ColumnPlan[]
  /** Composite indexes (`indexes` in the config, `(parent_id, position)` for children). */
  indexes: IndexPlan[]
  /** Child tables (repeaters, join tables) whose `parent_id` references this table. */
  children: TablePlan[]
}

export interface CollectionPlan {
  slug: string
  /** Singleton collections have an `integer` id that is always 1. */
  singleton: boolean
  main: TablePlan
  /** Present when `drafts` is not false: same data columns, plus version metadata, plus mirrored child tables. */
  versions: TablePlan | null
}

/** Core tables collections may reference. */
const MEDIA_TABLE = 'media'
const USERS_TABLE = 'users'

type Side = 'main' | 'versions'

interface PlanContext {
  side: Side
  drafts: boolean
  singleton: boolean
}

/**
 * Turns a collection definition into its table plan. The mapping (docs/collections.md):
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
    versions.indexes.push({ name: `${name}_parent_idx`, columns: ['parent_id', 'version_created_at'], unique: false })
  }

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
        table.indexes.push({ name: `${table.name}_${name}_idx`, columns: [name], unique: false })
      }
      table.columns.push(column)
    }

    switch (field.kind) {
      case 'text':
      case 'textarea':
      case 'email':
      case 'url':
      case 'slug':
        scalar({ kind: 'text' })
        break
      case 'number':
        scalar(field.decimals ? { kind: 'numeric', scale: field.decimals } : { kind: 'integer' })
        break
      case 'toggle':
        scalar({ kind: 'boolean' }, { notNull: true, default: 'false' })
        break
      case 'date':
        scalar(field.time ? { kind: 'timestamptz' } : { kind: 'date' })
        break
      case 'select':
        scalar({ kind: 'text' }, onMain ? { allowedValues: field.options.map(option => option.value) } : {})
        break
      case 'richtext':
        scalar({ kind: 'jsonb', tsType: 'RichTextValue' })
        break
      case 'blocks':
        table.columns.push({ name, fieldPath, type: { kind: 'jsonb', tsType: 'BlockTree' }, notNull: true, default: `'[]'::jsonb` })
        break
      case 'image':
      case 'file':
        table.columns.push({
          name: `${name}_id`,
          fieldPath,
          type: { kind: 'uuid' },
          notNull,
          references: { table: MEDIA_TABLE, column: 'id', onDelete: restrict }
        })
        break
      case 'relation':
        if (field.many) {
          const join: TablePlan = {
            name: childTableName(table.name, name),
            role: 'join',
            fieldPath,
            columns: [
              ...childSystemColumns(table, context),
              {
                name: `${tableName(field.to)}_id`,
                fieldPath,
                type: { kind: 'uuid' },
                notNull: onMain,
                references: { table: tableName(field.to), column: 'id', onDelete: restrict }
              }
            ],
            indexes: [],
            children: []
          }
          join.indexes.push({ name: `${join.name}_parent_idx`, columns: ['parent_id', 'position'], unique: false })
          table.children.push(join)
        } else {
          table.columns.push({
            name: `${name}_id`,
            fieldPath,
            type: { kind: 'uuid' },
            notNull,
            references: { table: tableName(field.to), column: 'id', onDelete: restrict }
          })
        }
        break
      case 'link':
        table.columns.push(
          { name: `${name}_kind`, fieldPath, type: { kind: 'text' }, notNull, ...(onMain ? { allowedValues: ['page', 'url'], linkKind: true } : {}) },
          { name: `${name}_page_id`, fieldPath, type: { kind: 'uuid' }, notNull: false, references: { table: tableName('pages'), column: 'id', onDelete: restrict } },
          { name: `${name}_url`, fieldPath, type: { kind: 'text' }, notNull: false },
          { name: `${name}_anchor`, fieldPath, type: { kind: 'text' }, notNull: false },
          { name: `${name}_new_tab`, fieldPath, type: { kind: 'boolean' }, notNull: true, default: 'false' }
        )
        break
      case 'group':
        addFields(table, field.fields, path, context)
        break
      case 'repeater': {
        const child: TablePlan = {
          name: childTableName(table.name, name),
          role: 'repeater',
          fieldPath,
          columns: childSystemColumns(table, context),
          indexes: [],
          children: []
        }
        child.indexes.push({ name: `${child.name}_parent_idx`, columns: ['parent_id', 'position'], unique: false })
        addFields(child, field.fields, [], context)
        table.children.push(child)
        break
      }
    }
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
    table.children.forEach(visit)
  }
  visit(plan.main)
  if (plan.versions) visit(plan.versions)
  if (tooLong.length) {
    throw new Error(`Collection "${plan.slug}": identifiers longer than ${MAX_IDENTIFIER_LENGTH} bytes: ${tooLong.join(', ')}. Use shorter slugs or field names.`)
  }
}
