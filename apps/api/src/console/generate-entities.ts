/**
 * `pnpm db:entities` — regenerates the tables of the entity declarations: core's collections (content entities)
 * into shade/modules/content/entries/server/collections.generated.sql.ts, byte-identical to before, and core's record
 * entities into their modules' `server/entities.generated.sql.ts` (none yet). A module's entities get their
 * tables in the module (`shade-module entities`, decision 0011).
 * Then run `pnpm db:generate` and review the SQL migration drizzle-kit writes (renames are asked interactively;
 * destructive changes are visible in review).
 *
 * `pnpm db:collections` is the old name of this command, kept as an alias until RS11's docs pass.
 */
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { builtinCollections, validateCollections } from '@shadestack/core/collections'
import { collectionPlanOf, contentEntity, planEntity, renderDrizzleSchema } from '@shadestack/core/collections/generate'

const target = fileURLToPath(new URL('../../../../shade/modules/content/entries/server/collections.generated.sql.ts', import.meta.url))

async function main(): Promise<void> {
  const collections = builtinCollections
  validateCollections(collections)
  // A collection is a content entity (RS5a): it is planned through planEntity like every entity.
  const source = renderDrizzleSchema(collections.map(collection => collectionPlanOf(planEntity(contentEntity(collection, 'content')))))
  await writeFile(target, source)
  console.info(`[entities] wrote ${collections.length} content entities to ${target}`)
  console.info('[entities] next: pnpm db:generate, then review the migration')
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
