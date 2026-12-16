/**
 * Checks modules under development: each folder's `module.ts` is imported as SHADE_DEV_MODULES imports it, and its
 * manifest checked as the loader checks a module before it runs (`moduleProblems`, then each feature part's checks of
 * its files). For a module's developer, and Shade Desk's modules page, to see every problem at once instead of a site
 * that fails to start. It loads nothing into an instance and needs no database.
 *
 * Usage (from the repository root or apps/api; in a container: `node console/module.mjs`):
 *   module check [<folder>…] [--json]
 *
 * Without folders it checks those SHADE_DEV_MODULES names. One line per problem, or with `--json` one object on stdout:
 * `{ ok, modules: [{ folder, name, problems }] }`; `name` is null when the folder's module could not be imported, and
 * `problems` then says why.
 *
 * Exit code: 0 no module has a problem, 1 one has, or the usage was wrong.
 */
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { configureLog } from '@shadestack/core/services'
import { folderProblems, loadDevModules, moduleProblems, type DevModule } from '@shadestack/core/installed'
import { loadConfig } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'

const USAGE = 'usage: module check [<folder>…] [--json]'

export interface CheckedModule {
  folder: string
  name: string | null
  problems: string[]
}

/** One folder's module, checked; a module that cannot be imported is its one problem. */
export async function checkModuleFolder(folder: string, load: (folder: string) => Promise<DevModule> = async dir => (await loadDevModules([dir]))[0]!): Promise<CheckedModule> {
  let loaded: DevModule
  try {
    loaded = await load(folder)
  } catch (error) {
    return { folder, name: null, problems: [(error as Error).message] }
  }
  const { plugin: module, dir } = loaded
  return { folder, name: module.name, problems: [...moduleProblems(module), ...folderProblems(module, dir)] }
}

export interface ModuleDeps {
  /** The folders SHADE_DEV_MODULES names, read only when no folder is given. */
  linked: () => string[]
  check: (folder: string) => Promise<CheckedModule>
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runModule(argv: string[], deps: ModuleDeps): Promise<number> {
  let values
  let positionals
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: { json: { type: 'boolean', default: false } }, strict: true, allowPositionals: true }))
  } catch (error) {
    deps.err(`${(error as Error).message}\n${USAGE}`)
    return 1
  }
  const [action, ...given] = positionals
  if (action !== 'check') {
    deps.err(USAGE)
    return 1
  }
  const folders = given.length ? given.map(folder => resolve(folder)) : deps.linked()
  const modules: CheckedModule[] = []
  for (const folder of folders) modules.push(await deps.check(folder))
  const ok = modules.every(each => !each.problems.length)
  if (values.json) {
    deps.out(JSON.stringify({ ok, modules }))
  } else if (!folders.length) {
    deps.out('No module to check: give its folder, or set SHADE_DEV_MODULES.')
  } else {
    for (const each of modules) {
      const label = each.name ?? each.folder
      if (!each.problems.length) deps.out(`ok       ${label}`)
      else for (const problem of each.problems) deps.out(`failed   ${label}: ${problem}`)
    }
  }
  return ok ? 0 : 1
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  configureLog({ write: line => process.stderr.write(`${line}\n`) })
  return runModule(argv, {
    linked: () => loadConfig().devModules,
    check: folder => checkModuleFolder(folder),
    out: line => console.log(line),
    err: line => console.error(line)
  })
}

// Run only when executed directly (the source or the bundled console/module.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
