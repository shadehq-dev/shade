/**
 * `pnpm db:collections` — regenerates shade/features/entries/server/collections.generated.sql.ts from the built-in
 * collections; a plugin's collections get their tables in the plugin (`shade-plugin collections`, decision 0007).
 * Then run `pnpm db:generate` and review the SQL migration drizzle-kit writes (renames are asked interactively;
 * destructive changes are visible in review).
 */
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { listBlocks } from '@shadestack/core/blocks'
import { builtinCollections, validateCollections } from '@shadestack/core/collections'
import { planCollection, renderDrizzleSchema } from '@shadestack/core/collections/generate'

const target = fileURLToPath(new URL('../../../../shade/features/entries/server/collections.generated.sql.ts', import.meta.url))

async function main(): Promise<void> {
  const collections = builtinCollections
  validateCollections(collections, { blockTypes: listBlocks().map(block => block.type) })
  const source = renderDrizzleSchema(collections.map(planCollection))
  await writeFile(target, source)
  console.info(`[collections] wrote ${collections.length} collections to ${target}`)
  console.info('[collections] next: pnpm db:generate, then review the migration')
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
