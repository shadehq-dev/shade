import type { PgTable } from 'drizzle-orm/pg-core'
// Browser-safe: only type imports of the db (`db/client.ts` pulls the postgres driver in as a value), so
// `kernel/entities/index.ts` — imported by shared (browser) code — stays out of the admin bundle. The one thing that
// needs the db as a value, `entityTableAccess`, lives in `table-access.ts`, which this file never imports.
import type { DbOrTx } from '../db/client.ts'
import type { EntityDeclaration } from './define.ts'

/*
 * The entity export registry (RS5d): every entity an instance's export writes from its declaration, one file each
 * (`entities/<module>/<entity>.ndjson`). A module registers its own entities — core's accounts module does, so the
 * always-on export never imports the switchable accounts module; the export reads this registry instead. The kernel
 * names no module: what a module registers carries the accessors it made with its own `own(...)` (decision 0019 point
 * 8.1), so the export runs each entity's rows as that module, like every registered callback.
 */

/** How the export reaches an entity's main table: both run as the entity's module, whoever's handle they are given. */
export interface EntityExportAccess {
  /** Every row of the main table, a page at a time by keyset, never the whole table into memory. */
  rows: (db: DbOrTx) => AsyncGenerator<Record<string, unknown>>
  /** Writes rows into the main table (the import), a page at a time. */
  insert: (db: DbOrTx, rows: Record<string, unknown>[]) => Promise<void>
}

/** One registered entity export: the declaration, its main table, and the module-scoped access to it. */
export interface EntityExport {
  entity: EntityDeclaration
  table: PgTable
  access: EntityExportAccess
}

const exports = new Map<string, EntityExport>()

const keyOf = (entity: Pick<EntityDeclaration, 'module' | 'name'>): string => `${entity.module}/${entity.name}`

/**
 * Registers one entity for the instance's export, from its declaration: the export writes its main table's rows, the
 * fields in declaration order, references by id, its personal fields marked in the manifest. `access` is what the
 * declaring module made with its own `own(...)`: the export hands it its handle and the statements run as the module.
 * Throws when the entity is registered already.
 */
export function registerEntityExport(entity: EntityDeclaration, table: PgTable, access: EntityExportAccess): void {
  const key = keyOf(entity)
  if (exports.has(key)) throw new Error(`Entity export "${key}" is registered already`)
  exports.set(key, { entity, table, access })
}

/** Forgets every registered entity export (the catalog loads again; tests). */
export function resetEntityExports(): void {
  exports.clear()
}

/** Every registered entity export, sorted by module and name: the export writes them in this order. */
export function entityExports(): readonly EntityExport[] {
  return [...exports.values()].sort((a, b) => keyOf(a.entity).localeCompare(keyOf(b.entity)))
}

/** The registered entity export of `<module>/<name>`, or null. */
export function entityExportOf(module: string, name: string): EntityExport | null {
  return exports.get(`${module}/${name}`) ?? null
}
