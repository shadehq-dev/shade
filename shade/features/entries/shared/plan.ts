import type { ColumnPlan, ColumnType, FieldDescriptor, IndexPlan, TablePlan } from '../../../fields/index.ts'
import type { EntityBehaviour, EntityDeclaration, EntityIndex } from '../../../kernel/entities/index.ts'
import type { CollectionConfig } from './define.ts'
import { contentEntity } from './define.ts'
import { childTableName, columnName, MAX_IDENTIFIER_LENGTH, tableName, versionsTableName } from './naming.ts'
import { fieldType, isTranslatable } from '../../../fields/index.ts'

/*
 * The generator works in two steps, both pure functions:
 *   1. planEntity(declaration) → EntityPlan  (what tables/columns must exist — testable data; a collection plans
 *      through it as a content entity, planCollection is the collection-shaped view of it)
 *   2. renderDrizzleSchema()   → TypeScript source for shade/features/entries/server/collections.generated.sql.ts
 * drizzle-kit then diffs that schema against the database and writes the SQL migration.
 */

// Field types plan with these (decision 0008); here for the engine's own callers.
export type { ColumnPlan, ColumnType, IndexPlan, TablePlan }

export interface CollectionPlan {
  slug: string
  /** Singleton collections have an `integer` id that is always 1. */
  singleton: boolean
  main: TablePlan
  /** Present when `drafts` is not false: same data columns, plus version metadata, plus mirrored child tables. */
  versions: TablePlan | null
}

/**
 * An entity's table plan (RS5a): `planEntity` generalises `planCollection`. A content entity plans exactly the
 * tables a collection plans today; a record entity plans one table (plus child tables for repeaters).
 */
export interface EntityPlan {
  /** The declaration's name (a collection's slug). */
  name: string
  /** The module that owns the entity and its tables. */
  module: string
  behaviour: EntityBehaviour
  singleton: boolean
  main: TablePlan
  /** Only a content entity with drafts has versions. */
  versions: TablePlan | null
}

/** The core table versions reference (their author): the team's (decision 0010). */
const TEAM_TABLE = 'team_members'

type Side = 'main' | 'versions'

interface PlanContext {
  side: Side
  drafts: boolean
  singleton: boolean
}

/**
 * Turns a collection definition into its table plan. The mapping (shade-docs: content/4.developers/2.collections.md):
 *
 * | Field | Storage |
 * | --- | --- |
 * | text, textarea, email, url, slug | `text` |
 * | number | `integer`, or `numeric(p, decimals)` when `decimals` is set |
 * | toggle | `boolean not null default false` |
 * | date | `date`, or `timestamptz` when `time` |
 * | select | `text` + check constraint on the option values |
 * | richtext | `jsonb` (document) |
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
 *   `published_at`, `created_at`, `updated_at`, `created_by`, `updated_by` (→ accounts, set null).
 * - versions: `id uuid pk`, `parent_id` (→ main, cascade), `version_note`, `version_author_id` (→ accounts),
 *   `version_created_at`, then the same data columns **without unique constraints or checks** (history repeats
 *   values, and must stay readable when options change). Repeater/join tables are mirrored under the versions
 *   table (`<versions>_<name>`).
 * - `notNull` only for `required` fields on the main side when drafts are off; drafts may be incomplete,
 *   so required-ness is enforced by `buildEntrySchema(…, 'publish')`, not by the database.
 * - Indexes: per-field `index`/`unique`, config `indexes`, `status` and `updated_at` on non-singleton main tables,
 *   `(parent_id, position)` on every child table, `(parent_id, version_created_at)` on versions. Published reads look
 *   values up in the versions table, so it gets every per-field and config index of the main table as a plain one
 *   (versions share values), its `_locales` table `(locale, column)` for those columns, and the main table a unique
 *   index on `published_version_id` where it is set (the join's index; a version is one entry's published one).
 * - References to media, pages (links) and related entries: `on delete restrict` from main and child tables
 *   (the services report a CONFLICT before the database has to), `on delete set null` from versions tables
 *   (history must never block a delete). Parent references: `on delete cascade`.
 * - Child-table parent keys are named explicitly `<table>_parent_fk`; drizzle's default names exceed
 *   Postgres's 63-byte limit on nested tables (it would silently truncate them and drift on every migration).
 * Throws for names longer than MAX_IDENTIFIER_LENGTH.
 */
/** The collection-shaped view of a content entity's plan, for the collections' renderer (render.ts). */
export function collectionPlanOf(plan: EntityPlan): CollectionPlan {
  return { slug: plan.name, singleton: plan.singleton, main: plan.main, versions: plan.versions }
}

export function planCollection(collection: CollectionConfig): CollectionPlan {
  return collectionPlanOf(planEntity(contentEntity(collection, 'content')))
}

/**
 * Turns an entity declaration into its table plan. A `content` entity is a collection: it plans exactly today's
 * tables (main, versions, child and locales tables). A `record` entity plans one table — `id`, the field columns,
 * child tables for repeaters, and created/updated with who made it — with no versions and no publishing.
 */
export function planEntity(entity: EntityDeclaration): EntityPlan {
  if (entity.behaviour === 'content') return planContentEntity(entity as EntityDeclaration & CollectionConfig)
  return planRecordEntity(entity)
}

/** A content entity's plan: the collection's tables, exactly as `planCollection` has always planned them. */
function planContentEntity(entity: EntityDeclaration & CollectionConfig): EntityPlan {
  const collection = entity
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
  const teamRef = { table: TEAM_TABLE, column: 'id', onDelete: 'set null' } as const
  main.columns.push(
    { name: 'created_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: true, default: 'now()' },
    { name: 'updated_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: true, default: 'now()' },
    { name: 'created_by', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: teamRef },
    { name: 'updated_by', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: teamRef }
  )

  // Config-level composite indexes, then the list screen's system indexes.
  main.indexes.push(...configIndexes(collection.indexes as readonly EntityIndex[] | undefined, main, true))
  if (!singleton) {
    if (drafts) main.indexes.push({ name: `${mainName}_status_idx`, columns: ['status'], unique: false })
    main.indexes.push({ name: `${mainName}_updated_at_idx`, columns: ['updated_at'], unique: false })
  }
  if (drafts) main.indexes.push({ name: indexName(`${mainName}_published_version_unique`), columns: ['published_version_id'], unique: true, whereNotNull: ['published_version_id'] })

  let versions: TablePlan | null = null
  if (drafts) {
    const name = versionsTableName(collection.slug)
    versions = buildTable(name, 'versions', [], collection.fields, { side: 'versions', drafts, singleton })
    versions.columns.unshift(
      { name: 'id', fieldPath: [], type: { kind: 'uuid' }, notNull: true, default: 'gen_random_uuid()' },
      { name: 'version_note', fieldPath: [], type: { kind: 'text' }, notNull: false },
      { name: 'version_author_id', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: teamRef },
      { name: 'version_created_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: true, default: 'now()' },
      {
        name: 'parent_id',
        fieldPath: [],
        type: singleton ? { kind: 'integer' } : { kind: 'uuid' },
        notNull: true,
        references: { table: mainName, column: 'id', onDelete: 'cascade' }
      }
    )
    versions.indexes.push(...configIndexes(collection.indexes as readonly EntityIndex[] | undefined, versions, false))
    versions.indexes.push({ name: indexName(`${name}_parent_idx`), columns: ['parent_id', 'version_created_at'], unique: false })
  }

  addLocaleTables(main, singleton)
  if (versions) addLocaleTables(versions, false)

  const plan: EntityPlan = { name: entity.name, module: entity.module, behaviour: 'content', singleton, main, versions }
  assertIdentifierLengths(plan)
  return plan
}

/**
 * A record entity's plan: one table (plus child tables for repeaters). The row carries `id`, the field columns,
 * `created_at`/`updated_at` and who made it (`created_by`/`updated_by`, the team's table), like a collection's main
 * table without publishing: no versions, no status, and no locales table (a record is one row, not per-language
 * content). Required fields are not-null (there are no drafts to let an incomplete row through).
 */
function planRecordEntity(entity: EntityDeclaration): EntityPlan {
  const mainName = tableName(entity.name)
  const main = buildTable(mainName, 'main', [], entity.fields as readonly FieldDescriptor[], { side: 'main', drafts: false, singleton: false })
  main.columns.unshift({ name: 'id', fieldPath: [], type: { kind: 'uuid' }, notNull: true, default: 'gen_random_uuid()' })
  const teamRef = { table: TEAM_TABLE, column: 'id', onDelete: 'set null' } as const
  main.columns.push(
    { name: 'created_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: true, default: 'now()' },
    { name: 'updated_at', fieldPath: [], type: { kind: 'timestamptz' }, notNull: true, default: 'now()' },
    { name: 'created_by', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: teamRef },
    { name: 'updated_by', fieldPath: [], type: { kind: 'uuid' }, notNull: false, references: teamRef }
  )
  main.indexes.push(...configIndexes(entity.indexes as readonly EntityIndex[] | undefined, main, true))
  main.indexes.push({ name: indexName(`${mainName}_updated_at_idx`), columns: ['updated_at'], unique: false })

  const plan: EntityPlan = { name: entity.name, module: entity.module, behaviour: 'record', singleton: false, main, versions: null }
  assertIdentifierLengths(plan)
  return plan
}

/** An entity's or collection's config `indexes` on `table`; on the versions table never unique (history repeats values). */
function configIndexes(indexes: readonly EntityIndex[] | undefined, table: TablePlan, onMain: boolean): IndexPlan[] {
  return (indexes ?? []).map((definition) => {
    const unique = onMain && !!definition.unique
    const columns = definition.fields.map(field => columnOf(table, field))
    const where = Object.entries(definition.where ?? {}).map(([field, value]) => ({ column: columnOf(table, field), value: value as string | number | boolean }))
    const when = where.length ? `_when_${where.map(part => part.column).join('_')}` : ''
    return { name: indexName(`${table.name}_${columns.join('_')}${when}_${unique ? 'unique' : 'idx'}`), columns, unique, ...(where.length ? { where } : {}) }
  })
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
      // On the versions table an indexed or unique field gets a plain index: published reads look it up there.
      if (onMain ? field.index && !field.unique : field.index || field.unique) {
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
    // An entity-level reference (RS5a): a `<name>_id` column with a foreign key to the referred entity's table
    // (a relation field plans its own in `to`; `refersTo` is for the other kinds).
    if (field.refersTo) {
      table.columns.push({
        name: `${name}_id`,
        fieldPath,
        type: { kind: 'uuid' },
        notNull,
        references: { table: tableName(field.refersTo), column: 'id', onDelete: restrict }
      })
    }
  }
}

/**
 * Adds a `<table>_locales` table to `table` and every repeater table below it that has translatable columns: id,
 * `parent_id` (cascade), `locale`, then those columns, all nullable (missing text falls back to the default
 * language). Unique per (row, language); a column that is unique on the main table is unique per language, and on
 * the versions side a column indexed there is indexed per language (translated slugs, read by published reads).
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
          type: column.type.kind === 'jsonb' && column.type.tsType === 'NodeTree' ? { kind: 'jsonb', tsType: 'unknown' } : column.type,
          notNull: false,
          ...(column.references ? { references: column.references } : {})
        }))
      ],
      indexes: [{ name: indexName(`${name}_parent_locale_unique`), columns: ['parent_id', 'locale'], unique: true }],
      children: []
    }
    for (const column of translatable) {
      if (column.unique) locales.indexes.push({ name: indexName(`${name}_locale_${column.name}_unique`), columns: ['locale', column.name], unique: true })
      else if (table.role === 'versions' && column.index) locales.indexes.push({ name: indexName(`${name}_locale_${column.name}_idx`), columns: ['locale', column.name], unique: false })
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
function assertIdentifierLengths(plan: { name: string, main: TablePlan, versions: TablePlan | null }): void {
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
    throw new Error(`Entity "${plan.name}": identifiers longer than ${MAX_IDENTIFIER_LENGTH} bytes: ${tooLong.join(', ')}. Use shorter names or field names.`)
  }
}
