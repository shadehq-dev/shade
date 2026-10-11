import type * as z from 'zod'
import type { CollectionConfig } from '../features/entries/shared/define'
import type { EntrySchemaMode } from '../features/entries/shared/zod'
import type { FieldDescriptor } from '../features/entries/shared/fields'
import type { ColumnPlan, ColumnType, TablePlan } from '../features/entries/shared/plan'

/*
 * A field type is one folder under shade/fields/<kind>/ (decision 0009): `shared.ts` (descriptor, validation,
 * columns, checks, admin behaviour — browser-safe), `server.ts` (row mapping, filters, references) and `admin/`
 * (the editor component). The content engine looks types up by kind instead of switching over them; it only
 * knows the three structures a type can have: columns of its own, nested fields in the same table (`group`) or a
 * child table (`repeater`), and a join table to another collection (`relation` with `many`).
 */

/** Built by the engine for one field's Zod schema (features/entries/shared/zod.ts). */
export interface SchemaContext {
  mode: EntrySchemaMode
  /** Publishing a required field: empty values must fail. */
  required: boolean
  /** Strict object schema of nested fields, in the same mode. */
  object: (fields: readonly FieldDescriptor[]) => z.ZodType
  /**
   * A list item: like `object`, plus an optional `id` (the stored item's id, so saving updates it in place and its
   * translations stay attached, decision 0015).
   */
  item: (fields: readonly FieldDescriptor[]) => z.ZodType
  /** Applies missing-value handling with `fallback` (see `withPresence`). */
  presence: (schema: z.ZodType, fallback: unknown) => z.ZodType
}

/**
 * `value`: the schema of a present value; the engine adds nullability, defaults and required-ness (lists, flagged
 * with `list`, default to `[]` and are never null). `complete`: the type handled all of that itself.
 */
export type FieldSchema = { value: z.ZodType, list?: boolean } | { complete: z.ZodType }

/** Built by the table planner for one field (features/entries/shared/plan.ts). */
export interface PlanContext {
  /** Column name of the field, group prefixes included: `seo_title`. */
  name: string
  /** Field path from the collection root: `['seo', 'title']`. */
  fieldPath: string[]
  /** Required, on the main table, in a collection without drafts. */
  notNull: boolean
  /** Planning the main table (constraints and indexes live there; versions only mirror the data). */
  onMain: boolean
  /** `restrict` on the main side; `set null` on versions, which may outlive what they point to. */
  onDelete: 'restrict' | 'set null'
  /** Adds the field's single column, with `unique`/`index` from the descriptor. */
  scalar: (type: ColumnType, extra?: Partial<ColumnPlan>) => void
  /** Adds a column as given (several columns, references). */
  column: (column: ColumnPlan) => void
  /** Adds a child table (`id`, `position`, `parent_id` and its index already in place) and returns it. */
  child: (role: 'repeater' | 'join') => TablePlan
  /** Adds the columns of nested fields: to this table under `prefix`, or to a child table. */
  fields: (table: TablePlan | 'this', fields: readonly FieldDescriptor[], prefix: string[]) => void
  /** Table name of a collection: `tableName('pages')`. */
  tableName: (slug: string) => string
}

/** Built by `validateCollections` for one field (features/entries/shared/registry.ts). */
export interface ValidateContext {
  /** `collection "x", field "a.b"`, for messages. */
  label: string
  problems: string[]
  /** Every collection of the content model, by slug. */
  collections: ReadonlyMap<string, CollectionConfig>
  /** Registered block types, when known. */
  blockTypes?: ReadonlySet<string>
}

/** The browser-safe part of a field type: `fields/<kind>/shared.ts`. */
export interface SharedFieldType<F extends FieldDescriptor = FieldDescriptor> {
  kind: F['kind']
  /** Admin component that edits it, found in `fields/<kind>/admin/` (several kinds may share one). */
  component: string
  /** A plain value in one column: may be indexed, unique, filtered and sorted. */
  scalar?: boolean
  /** May be a collection's `titleField`. */
  title?: boolean
  /** May be a collection's `slugField`. */
  slugSource?: boolean
  /**
   * Whether values are stored per language by default (decision 0015). `undefined`: the type cannot be translated
   * (numbers, dates, relations, images…; groups and repeaters are structure, their members decide).
   */
  translatable?: boolean
  /** Nested fields: stored in this table under the field's prefix (`same`) or one row per item in a child table. */
  nested?: (field: F) => { fields: readonly FieldDescriptor[], table: 'same' | 'child' }
  /** Slug of the collection this field joins to through a join table, or null. */
  joins?: (field: F) => string | null
  schema: (field: F, context: SchemaContext) => FieldSchema
  plan: (field: F, context: PlanContext) => void
  validate?: (field: F, context: ValidateContext) => void
  /** Value a new item starts with (block props, repeater items); `defaultValue` wins when set. */
  emptyValue: (field: F, emptyItem: (fields: readonly FieldDescriptor[]) => Record<string, unknown>) => unknown
  /** Text for a list cell. `t` is the admin's translate function. Default: the value as text. */
  cell?: (field: F, value: unknown, t: (key: string, values?: Record<string, unknown> | number) => string) => string
}
