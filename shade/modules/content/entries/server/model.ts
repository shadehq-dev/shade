import { registerContentCheck } from '../../../../kernel/references/index.ts'
import { getCollection, propertyName, type CollectionConfig } from '../shared/index.ts'
import type { FieldDescriptor } from '../../fields/index.ts'
import { getTableColumns, getTableName, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { notFound } from '../../../../kernel/errors.ts'
import { collectionTables as collectionTablesTable } from './collections.generated.sql.ts'
import { own } from './data.ts'

/*
 * How the generic entry service finds a collection's tables. The generated schema
 * (shade/features/entries/server/collections.generated.sql.ts) exports `collectionTables`: per slug the main and versions
 * tables, and their child tables keyed by field path. Everything here works on those Drizzle objects and the
 * collection's field descriptors; column names follow @shadestack/collections' naming rules.
 */

/** One side of a collection: the main (working copy) or versions (snapshots) table with its child tables. */
export interface Side {
  kind: 'main' | 'versions'
  table: PgTable
  /** Repeater and join tables keyed by field path (`items`, `items.children`). */
  children: Record<string, PgTable>
  /** `_locales` tables keyed by the field path of the table they belong to (`''` for this side's own table). */
  locales: Record<string, PgTable>
}

export interface Model {
  slug: string
  config: CollectionConfig
  fields: readonly FieldDescriptor[]
  drafts: boolean
  singleton: boolean
  main: Side
  versions: Side | null
  /** Field used as the entry title in lists, references and history: `titleField` or the first text field. */
  titleField: string | null
}

type GeneratedTables = Readonly<Record<string, {
  readonly main: PgTable
  readonly versions: PgTable | null
  readonly children: Readonly<Record<string, PgTable>>
  readonly versionChildren: Readonly<Record<string, PgTable>>
  readonly locales?: Readonly<Record<string, PgTable>>
  readonly versionLocales?: Readonly<Record<string, PgTable>>
}>>

/**
 * Modules' collections' tables (decision 0011): a module generates them with its own migrations
 * (`shade-module collections`) and declares the lookup in its manifest (`db.collectionTables`); the module loader
 * registers it here. Core's generated file holds only the built-in collections.
 */
let moduleTables: GeneratedTables = {}

/** Registers a module's generated `collectionTables` (by slug). Throws for a slug that has tables already. */
export function registerCollectionTables(bySlug: Record<string, unknown>): void {
  for (const slug of Object.keys(bySlug)) {
    if (moduleTables[slug] || (collectionTablesTable as Record<string, unknown>)[slug]) throw new Error(`Collection "${slug}" already has tables`)
  }
  Object.assign(moduleTables, bySlug as GeneratedTables)
}

/** Forgets a module's collection tables (the module loader's reset before it loads again). */
export function unregisterCollectionTables(slugs: readonly string[]): void {
  moduleTables = Object.fromEntries(Object.entries(moduleTables).filter(([slug]) => !slugs.includes(slug))) as GeneratedTables
}

/** The tables of every collection with tables: core's built-in ones and the loaded modules'. */
function generatedTables(): GeneratedTables {
  const builtIn: GeneratedTables = collectionTablesTable
  return { ...builtIn, ...moduleTables }
}

/** The main table of every collection with tables, by slug. */
export function collectionMainTables(): Record<string, PgTable> {
  return Object.fromEntries(Object.entries(generatedTables()).map(([slug, generated]) => [slug, generated.main]))
}

/**
 * Resolves a registered collection and its tables. NOT_FOUND for unknown slugs; an Error (a deployment bug, not
 * a user error) when the collection is registered but its tables were never generated.
 */
export function resolveModel(slug: string): Model {
  const config = getCollection(slug)
  if (!config) throw notFound({ key: 'entries.errors.unknownCollectionNamed', params: { slug } }, `Unknown collection "${slug}"`)
  const generated = generatedTables()[slug]
  if (!generated) {
    throw new Error(`Collection "${slug}" has no tables. Run \`pnpm db:collections && pnpm db:generate\` (a plugin's: \`shade-module collections\`, then its db:generate) and migrate.`)
  }
  const drafts = config.drafts !== false
  return {
    slug,
    config,
    fields: config.fields,
    drafts,
    singleton: config.singleton === true,
    main: { kind: 'main', table: generated.main, children: generated.children, locales: generated.locales ?? {} },
    versions: drafts && generated.versions ? { kind: 'versions', table: generated.versions, children: generated.versionChildren, locales: generated.versionLocales ?? {} } : null,
    titleField: config.titleField ?? config.fields.find(field => field.kind === 'text')?.name ?? null
  }
}

/** A Drizzle column by its snake_case database name. */
export function column(table: PgTable, name: string): PgColumn {
  const found = (getTableColumns(table) as Record<string, PgColumn>)[propertyName(name)]
  if (!found) {
    throw new Error(`Column "${name}" is missing on table "${getTableName(table)}". Regenerate with \`pnpm db:collections\`.`)
  }
  return found
}

/** A child table by field path, or an Error when the generated schema is stale. */
export function childTable(side: Side, path: readonly string[]): PgTable {
  const table = side.children[path.join('.')]
  if (!table) throw new Error(`Child table for "${path.join('.')}" is missing. Regenerate with \`pnpm db:collections\`.`)
  return table
}

// Settings asks whether there is content before the default language may change (decision 0003): any entry of any
// collection.
registerContentCheck('entries', own(async (db) => {
  for (const table of Object.values(collectionMainTables())) {
    const [row] = await db.select({ found: sql<number>`1` }).from(table).limit(1)
    if (row) return true
  }
  return false
}))
