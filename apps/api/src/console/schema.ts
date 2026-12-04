/**
 * Lists the database's secret columns: those core's tables and the installed modules' tables mark secret where they
 * are defined (`markSecret`, kernel/db/columns.ts), never guessed from a name. For whoever gives a person or a tool
 * read access to the database, such as Shade Desk's read-only role, which is granted every column but these.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/schema.mjs`):
 *   schema --secrets [--json]
 *
 * One `table.column` per line, or with `--json` one object on stdout: `{ secrets: [{ table, column, module? }] }`,
 * sorted by table and column, `plugin` naming the module whose table it is. The installed modules are loaded first, as
 * `export` loads them; one that could not be loaded is named on stderr and its columns are missing, so the command
 * fails. The log goes to stderr.
 *
 * Exit code: 0 listed, 1 a module could not be loaded or the usage was wrong.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb, secretColumnsIn, type SecretColumn } from '@shadestack/core/db'
import { coreSecretColumns, type ShadeModule } from '@shadestack/core/installed'
import { configureLog } from '@shadestack/core/services'
import { loadConfig } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { loadConsoleModules } from './modules.ts'

const USAGE = 'usage: schema --secrets [--json]'

export type ListedSecret = SecretColumn & { plugin?: string }

/** The secret columns of core's tables and of the modules' (their `db.tables` and collection tables), sorted. */
export function secretColumnsOf(plugins: readonly Pick<ShadeModule, 'name' | 'db'>[], core: readonly SecretColumn[] = coreSecretColumns()): ListedSecret[] {
  const fromModules = plugins.flatMap(plugin => plugin.db
    ? secretColumnsIn([...Object.values(plugin.db.tables), ...Object.values(plugin.db.collectionTables ?? {})]).map(column => ({ ...column, plugin: plugin.name }))
    : [])
  return [...core, ...fromModules].sort((a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column))
}

export interface SchemaDeps {
  /** Loads the installed modules: those loaded, and the names of those left out. */
  plugins: () => Promise<{ loaded: readonly Pick<ShadeModule, 'name' | 'db'>[], leftOut: string[] }>
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runSchema(argv: string[], deps: SchemaDeps): Promise<number> {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { secrets: { type: 'boolean', default: false }, json: { type: 'boolean', default: false } }, strict: true, allowPositionals: false }))
  } catch (error) {
    deps.err(`${(error as Error).message}\n${USAGE}`)
    return 1
  }
  if (!values.secrets) {
    deps.err(`Say what to list: --secrets\n${USAGE}`)
    return 1
  }
  const { loaded, leftOut } = await deps.plugins()
  if (leftOut.length) {
    deps.err(`Not loaded: ${leftOut.join(', ')} (could not be loaded, or switched on but not installed here), so their secret columns are not known. The log says why.`)
    return 1
  }
  const secrets = secretColumnsOf(loaded)
  if (values.json) deps.out(JSON.stringify({ secrets }))
  else for (const { table, column } of secrets) deps.out(`${table}.${column}`)
  return 0
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  // The modules' loading logs; stdout holds the list only.
  configureLog({ write: line => process.stderr.write(`${line}\n`) })
  const config = loadConfig()
  const db = createDb(config.DATABASE_URL, { max: 1 })
  try {
    return await runSchema(argv, {
      plugins: () => loadConsoleModules(config, db),
      out: line => console.log(line),
      err: line => console.error(line)
    })
  } finally {
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/schema.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
