/*
 * What a field produces (decision 0008): the columns and tables a field type plans for its value, and the modes its
 * schema validates in. The content engine (features/entries) plans whole collections from these; a field type only
 * describes its own part, so it needs nothing of the engine.
 */

export type EntrySchemaMode
  /** Full validation for publishing: required fields must be present. */
  = | 'publish'
  /** Drafts may be incomplete: required becomes optional, formats are still checked. */
    | 'draft'
  /** Partial update: every field optional, provided values fully checked. */
    | 'patch'

export type ColumnType
  = | { kind: 'text' }
    | { kind: 'integer' }
    | { kind: 'numeric', scale: number }
    | { kind: 'boolean' }
    | { kind: 'date' }
    | { kind: 'timestamptz' }
    | { kind: 'uuid' }
    | { kind: 'jsonb', tsType: 'RichTextValue' | 'NodeTree' | 'unknown' }
    /** A json field's declared type (`valueType`): its name, imported from `from` in the generated file. */
    | { kind: 'jsonb', tsType: string, from: string }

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
  /** Stores text in the default language; other languages go to the table's `locales` table (decision 0008). */
  translatable?: boolean
}

export interface IndexPlan {
  name: string
  columns: string[]
  unique: boolean
  /** A partial index: only rows whose columns hold these values (a collection's `indexes[].where`). */
  where?: { column: string, value: string | number | boolean }[]
  /** A partial index over the rows where these columns are set (the main table's `published_version_id`). */
  whereNotNull?: string[]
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
   * Text in the other languages (decision 0008): `<table>_locales` with `parent_id` (→ this row, cascade), `locale`
   * and the translatable columns, nullable. Only when this table has translatable columns.
   */
  locales?: TablePlan
}
