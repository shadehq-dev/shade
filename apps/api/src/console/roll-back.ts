/**
 * Rolls back the last applied migration with its rollback script, so the previous image runs on the database again
 * (decision 0058, amending 0017 for a release that converts stored data).
 *
 * Usage (from the repository root: `pnpm db:rollback <tag>`; in the production container of the NEW image, before the
 * previous image starts: `node console/roll-back.mjs <tag>`):
 *   node console/roll-back.mjs 0006_pages_content_node_trees
 *
 * Reads DATABASE_URL and MIGRATIONS_DIR as the API does. One transaction: the script, then the migration's row in
 * drizzle's history, so the next start applies it again. Refuses a migration without a rollback script, one that isn't
 * applied or isn't the last applied, and anything the script would lose; then nothing changes. Exits 1 with the reason.
 */
import { pathToFileURL } from 'node:url'
import { createDb, rollBackMigration } from '@shadecms/shade/db'
import { readDatabaseUrl, readMigrationsDir } from '../config'
import { loadEnvFiles } from '../env-file'

const USAGE = 'usage: roll-back <migration tag>, e.g. roll-back 0006_pages_content_node_trees'

/** The migration's tag, from the arguments: exactly one, as the journal names it. */
export function parseRollBackArgs(argv: readonly string[]): string {
  const [tag, ...rest] = argv
  if (!tag || rest.length || !/^\d{4}_[a-z0-9_]+$/.test(tag)) throw new Error(USAGE)
  return tag
}

/** Runs the command; returns the exit code. */
export async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  let tag: string
  try {
    tag = parseRollBackArgs(argv)
  } catch (error) {
    console.error((error as Error).message)
    return 1
  }
  const url = readDatabaseUrl()
  if (!url) {
    console.error('DATABASE_URL is not set (see .env.example)')
    return 1
  }
  const db = createDb(url, { max: 1 })
  try {
    await rollBackMigration(db, readMigrationsDir(), tag)
    console.log(`Rolled back ${tag}. Start the previous version now; the next update applies it again.`)
    return 0
  } catch (error) {
    const messages: string[] = []
    for (let at: unknown = error; at instanceof Error; at = at.cause) messages.push(at.message)
    console.error(`Not rolled back, nothing changed: ${messages.join(' / ')}`)
    return 1
  } finally {
    await db.$client.end()
  }
}

// Run only when executed directly (tsx or the bundled console/roll-back.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
