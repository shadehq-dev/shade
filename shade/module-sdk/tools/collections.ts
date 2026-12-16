import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { contentEntity } from '../../modules/content/entries/shared/define.ts'
import { collectionPlanOf, planEntity } from '../../modules/content/entries/shared/plan.ts'
import { renderDrizzleSchema } from '../../modules/content/entries/server/generate/render.ts'
import { validateCollections } from '../../modules/content/entries/shared/registry.ts'
import type { ShadeModule } from '../../kernel/modules/define.ts'

/*
 * A module's collections get tables of their own (decision 0011): `shade-module collections` writes their
 * Drizzle tables to `server/collections.generated.sql.ts`, as `pnpm db:entities` does core's. The module declares
 * them (`db.collectionTables`) and lists the file in its drizzle-kit schema, so `pnpm db:generate` puts the tables in
 * its own migrations next to its other tables. The name and shape stay; inside, a collection is a content entity
 * (RS5a), planned through `planEntity` and rendered exactly as before (byte-identical).
 */

/** Where the file goes, relative to the module's folder. */
const COLLECTIONS_FILE = 'server/collections.generated.sql.ts'

/** An empty lookup, so a module that imports the file loads before it was first generated. */
const EMPTY = 'export const collectionTables = {} as const\n'

/** Writes the tables of the module in `dir`; returns the file and how many collections it holds. */
export async function generateModuleCollections(dir: string): Promise<{ file: string, collections: number }> {
  const file = join(dir, COLLECTIONS_FILE)
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, EMPTY)
  }
  const entry = join(dir, 'module.ts')
  if (!existsSync(entry)) throw new Error(`No module.ts in ${dir}`)
  const plugin = ((await import(pathToFileURL(entry).href)) as { default?: ShadeModule }).default
  if (!plugin?.name) throw new Error(`${entry} has no plugin as its default export (defineModule)`)
  const collections = plugin.collections ?? []
  validateCollections(collections)
  // A collection is a content entity (RS5a): declared through defineEntity with the module's name, planned
  // through planEntity; the rendered file stays byte-identical.
  const plans = collections.map(collection => collectionPlanOf(planEntity(contentEntity(collection, plugin.name))))
  writeFileSync(file, plans.length ? renderDrizzleSchema(plans, { for: 'plugin' }) : EMPTY)
  return { file, collections: collections.length }
}
