import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { builtinBlocks } from '../../blocks/definitions'
import { planCollection, renderDrizzleSchema } from '../../features/entries/server/generate'
import { validateCollections } from '../../features/entries/shared/registry'
import type { ShadePlugin } from '../../platform/plugins/define'

/*
 * A plugin's collections get tables of their own (decision 0044, point 9): `shade-plugin collections` writes their
 * Drizzle tables to `server/collections.generated.sql.ts`, as `pnpm db:collections` does core's. The plugin declares
 * them (`db.collectionTables`) and lists the file in its drizzle-kit schema, so `pnpm db:generate` puts the tables in
 * its own migrations next to its other tables.
 */

/** Where the file goes, relative to the plugin's folder. */
export const COLLECTIONS_FILE = 'server/collections.generated.sql.ts'

/** An empty lookup, so a plugin that imports the file loads before it was first generated. */
const EMPTY = 'export const collectionTables = {} as const\n'

/** Writes the tables of the plugin in `dir`; returns the file and how many collections it holds. */
export async function generatePluginCollections(dir: string): Promise<{ file: string, collections: number }> {
  const file = join(dir, COLLECTIONS_FILE)
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, EMPTY)
  }
  const entry = join(dir, 'plugin.ts')
  if (!existsSync(entry)) throw new Error(`No plugin.ts in ${dir}`)
  const plugin = ((await import(pathToFileURL(entry).href)) as { default?: ShadePlugin }).default
  if (!plugin?.name) throw new Error(`${entry} has no plugin as its default export (definePlugin)`)
  const collections = plugin.collections ?? []
  // Their blocks may be SHADE's own or the plugin's.
  validateCollections(collections, { blockTypes: [...builtinBlocks, ...plugin.blocks?.definitions ?? []].map(block => block.type) })
  writeFileSync(file, collections.length ? renderDrizzleSchema(collections.map(planCollection), { for: 'plugin' }) : EMPTY)
  return { file, collections: collections.length }
}
