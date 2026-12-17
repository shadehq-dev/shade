/**
 * Loads a content export into an empty instance from the command line (decision 0007 point 11.12): the other half of
 * `export --content`, for a developer's machine (Shade Desk's pull) or a new instance.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/import.mjs`):
 *   import --content <file>   loads the .tar `export --content` wrote
 *
 * Nothing is written until the whole file was checked: every file's size and SHA-256 against its manifest, the export's
 * modules installed here, each collection's fields as the export declares them, and no media without their original.
 * The instance must be empty: no entries in any collection and no media (a new instance, or one emptied first). Then, in
 * one transaction: the media (checked, stripped and resized again as an upload is), the site's settings, the email
 * and accounts settings, the entries with their ids, drafts and published versions, and the modules'
 * settings. A setting its own service refuses is left as it is and named. Secrets are never in an export: set the SMTP
 * password and modules' secret settings (a payment key among them) again. Modules are not switched on: the command names those that
 * were on. Afterwards, build the site.
 *
 * It reads the same settings as the API (DATABASE_URL, the storage settings, the module packages' folder), so run it
 * where the API runs, after its migrations. It loads the installed modules without starting them, and refuses when one
 * cannot be loaded or is switched on but not installed. Audited `instance.import` as the console.
 *
 * Exit code: 0 loaded, 1 refused or failed.
 */
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createVault, importContent, isShadeError, type ContentImportResult } from '@shadestack/core/services'
import { createDb } from '@shadestack/core/db'
import { createFilesFor } from '../bootstrap/files.ts'
import { loadConfig } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { CACHES_CLEARED, cachesNotCleared, clearModuleCaches } from './caches.ts'
import { consoleContext } from './context.ts'
import { loadConsoleModules } from './modules.ts'
import { tarFileSource } from './tar-source.ts'

const USAGE = 'usage: import --content <file>'

export interface ImportDeps {
  /** Loads the modules; resolves to the names of those that could not be loaded or are on but not installed. */
  plugins: () => Promise<{ leftOut: string[] }>
  /** Reads the file and loads it. */
  load: (file: string) => Promise<ContentImportResult>
  /** Clears every module's cached values (`clearModuleCaches`); false when Redis cannot be reached. */
  clearCaches: () => Promise<boolean>
  out: (line: string) => void
}

/** Runs the command; returns the exit code. */
export async function runImport(argv: string[], deps: ImportDeps): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: { content: { type: 'boolean' } }, allowPositionals: true, strict: true })
  } catch {
    deps.out(USAGE)
    return 1
  }
  const [file, ...extra] = parsed.positionals
  if (!parsed.values.content || !file || extra.length) {
    deps.out(USAGE)
    return 1
  }
  const { leftOut } = await deps.plugins()
  if (leftOut.length) {
    deps.out(`Not imported: ${leftOut.join(', ')} could not be loaded or are switched on but not installed here. The log says why.`)
    return 1
  }
  try {
    const loaded = await deps.load(file)
    deps.out(`Loaded ${loaded.entries} entries in ${loaded.collections} collections, ${loaded.media} media items and ${loaded.entityRows} entity rows in ${loaded.entities} entity ${loaded.entities === 1 ? 'file' : 'files'}, with the settings.`)
    // What modules kept in their cache was read from what was there before: none of it may come back.
    deps.out(await deps.clearCaches() ? CACHES_CLEARED : cachesNotCleared('import'))
    for (const left of loaded.settingsLeft) deps.out(`Left as it was: ${left}`)
    if (loaded.modulesOn.length) deps.out(`On in the export, off here until you switch them on: ${loaded.modulesOn.join(', ')}.`)
    deps.out('Secrets are not in an export: set the SMTP password and modules\' secret settings (a payment key among them) again. Then build the site.')
    return 0
  } catch (error) {
    if (!isShadeError(error)) throw error
    deps.out(`${error.code}: ${error.message}`)
    for (const issue of error.issues ?? []) deps.out(`  ${issue.path}: ${issue.message}`)
    return 1
  }
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  const config = loadConfig()
  const db = createDb(config.DATABASE_URL, { max: 2 })
  const ctx = consoleContext(db, 'import', undefined, {
    files: createFilesFor(config),
    vault: createVault(config.APP_SECRET),
    apiUrl: config.apiUrl,
    adminUrl: config.adminUrl,
    // The site is built once the import is done, by whoever runs it: nothing to ask for here.
    rebuild: { request: () => {}, flush: async () => {} }
  })
  try {
    return await runImport(argv, {
      plugins: () => loadConsoleModules(config, db),
      load: async file => importContent(ctx, await tarFileSource(resolve(file))),
      clearCaches: () => clearModuleCaches(config.REDIS_URL, 'import'),
      out: line => console.log(line)
    })
  } finally {
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/import.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
