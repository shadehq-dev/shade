/**
 * `pnpm db:collections` — regenerates packages/db/src/schema/collections.generated.ts from the content model
 * (built-ins + this instance's collections + module collections). Then run `pnpm db:generate` and review the
 * SQL migration drizzle-kit writes (renames are asked interactively; destructive changes are visible in review).
 */
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { listBlocks } from '@shadecms/blocks'
import { validateCollections } from '@shadecms/collections'
import { planCollection, renderDrizzleSchema } from '@shadecms/collections/generate'
import { allCollections } from '../src/content'

const target = fileURLToPath(new URL('../../../packages/db/src/schema/collections.generated.ts', import.meta.url))

async function main(): Promise<void> {
  const collections = allCollections()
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
