import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { validateEntities, type EntityDeclaration } from '../../kernel/entities/index.ts'
import { planEntity } from '../../modules/content/entries/shared/plan.ts'
import { renderEntityTables } from '../../modules/content/entries/server/generate/render-entities.ts'
import type { ShadeModule } from '../../kernel/modules/define.ts'

/*
 * A module's record entities (RS5a) get their tables in the module: `shade-module entities` writes their Drizzle
 * tables to `server/entities.generated.sql.ts`, with the GENERATED header and a hash of the file in it (a generated
 * file is only ever written by the generator). The module lists the file in its drizzle-kit schema, so
 * `pnpm db:generate` puts the tables in its own migrations next to its other tables. Plugins declare no record
 * entities in 0.1.0; core's modules do (their generator is `pnpm db:entities`).
 */

/** Where the file goes, relative to the module's folder. */
const ENTITIES_FILE = 'server/entities.generated.sql.ts'

/** An empty lookup, so a module that imports the file loads before it was first generated. */
const EMPTY = 'export const entityTables = {} as const\n'

/** Writes the tables of the module's entity declarations in `dir`; returns the file and how many entities it holds. */
export async function generateModuleEntities(dir: string): Promise<{ file: string, entities: number }> {
  const file = join(dir, ENTITIES_FILE)
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, EMPTY)
  }
  const entry = join(dir, 'module.ts')
  if (!existsSync(entry)) throw new Error(`No module.ts in ${dir}`)
  const plugin = ((await import(pathToFileURL(entry).href)) as { default?: ShadeModule & { entities?: readonly EntityDeclaration[] } }).default
  if (!plugin?.name) throw new Error(`${entry} has no plugin as its default export (defineModule)`)
  const entities = plugin.entities ?? []
  // A declaration names only its own module's tables: the module that declares it is the one that owns them.
  for (const entity of entities) {
    if (entity.module !== plugin.name) throw new Error(`Entity "${entity.name}" declares module "${entity.module}", but ${plugin.name} declares it`)
  }
  validateEntities(entities)
  writeFileSync(file, entities.length
    ? renderEntityTables(entities.map(planEntity), { module: plugin.name, command: 'shade-module entities', for: 'plugin' })
    : EMPTY)
  return { file, entities: entities.length }
}
