/**
 * Checks modules under development and installs one package from a file.
 *
 * Usage (from the repository root or apps/api; in a container: `node console/module.mjs`):
 *   module check [<folder>…] [--json]
 *   module install <package-file> [--json]
 *
 * `check` imports each folder's `module.ts` as SHADE_DEV_MODULES imports it and checks its manifest as the loader
 * checks a module before it runs (`moduleProblems`, then each feature part's checks of its files): for a module's
 * developer, and Shade Desk's modules page, to see every problem at once instead of a site that fails to start. It
 * loads nothing into an instance and needs no database. Without folders it checks those SHADE_DEV_MODULES names.
 * One line per problem, or with `--json` one object on stdout: `{ ok, modules: [{ folder, name, problems }] }`;
 * `name` is null when the folder's module could not be imported, and `problems` then says why.
 *
 * `install` (batch RS6e, offline) installs one signed package from a `.shade-module` directory — the format
 * `shade-module build` writes (manifest.json + files/<sha256hex>) — through the same path a manual upload takes,
 * the consent recorded as the console's; it needs the database.
 * Prints the installed package, or with `--json` `{ installed: true, name, version }`.
 *
 * Exit code: 0 no module has a problem / the package installed, 1 one has / it was refused, or the usage was wrong.
 */
import { readFile as readFileText, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { configureLog, installModulePackageFromFile } from '@shadestack/core/services'
import { createDb } from '@shadestack/core/db'
import { folderProblems, loadDevModules, moduleProblems, type DevModule } from '@shadestack/core/installed'
import { loadConfig } from '../config.ts'
import { consoleContext, CONSOLE_ACTOR } from './context.ts'
import { loadEnvFiles } from '../env-file.ts'

const USAGE = 'usage: module check [<folder>…] [--json]\n       module install <package-dir> [--json]'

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
export async function runModule(argv: string[], deps: ModuleDeps & Partial<ModuleInstallDeps>): Promise<number> {
  let values
  let positionals
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: { json: { type: 'boolean', default: false } }, strict: true, allowPositionals: true }))
  } catch (error) {
    deps.err(`${(error as Error).message}\n${USAGE}`)
    return 1
  }
  const [action, ...given] = positionals
  if (action === 'install') {
    if (!deps.readFile || !deps.install) {
      deps.err(USAGE)
      return 1
    }
    return runModuleInstall(given, values, { out: deps.out, err: deps.err, readFile: deps.readFile, install: deps.install })
  }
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

/** What `module install <file>` needs beyond the shared out/err: the package directory and the install through the upload's path. */
export interface ModuleInstallDeps {
  /** Reads a .shade-module directory: the manifest and each file's bytes by path. */
  readFile: (path: string) => Promise<{ file: unknown, fileContents: Map<string, Buffer> }>
  /** Installs one package through the same path a manual upload takes; the consent is the console's. */
  install: (file: unknown, fileContents: ReadonlyMap<string, Buffer>) => Promise<{ name: string, version: string }>
  out: (line: string) => void
  err: (line: string) => void
}

/**
 * `module install <dir>` (batch RS6e, offline): one signed package from a `.shade-module` directory — the format
 * `shade-module build` writes — installed through the same path a manual upload takes, the consent recorded as
 * the console's. Exit code: 0 installed, 1 the directory was wrong or the package refused.
 */
export async function runModuleInstall(given: string[], values: { json?: boolean }, deps: ModuleInstallDeps & Partial<ModuleDeps>): Promise<number> {
  const [file] = given
  if (!file || given.length > 1) {
    deps.err(`usage: module install <package-dir> [--json]\n${USAGE}`)
    return 1
  }
  let parsed: { file: unknown, fileContents: Map<string, Buffer> }
  try {
    parsed = await deps.readFile(resolve(file))
  } catch (error) {
    deps.err(`Could not read ${file}: ${(error as Error).message}`)
    return 1
  }
  try {
    const summary = await deps.install(parsed.file, parsed.fileContents)
    if (values.json) deps.out(JSON.stringify({ installed: true, name: summary.name, version: summary.version }))
    else deps.out(`Installed ${summary.name}@${summary.version}. It runs after the next restart.`)
    return 0
  } catch (error) {
    deps.err(error instanceof Error ? error.message : String(error))
    return 1
  }
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  configureLog({ write: line => process.stderr.write(`${line}\n`) })
  const config = loadConfig()
  return runModule(argv, {
    linked: () => config.devModules,
    check: folder => checkModuleFolder(folder),
    install: async (file, fileContents) => {
      // The console acts as an admin with the image's release keys and the operator's keys, as the API does.
      const url = config.DATABASE_URL
      const db = createDb(url, { max: 1 })
      try {
        const ctx = consoleContext(db, 'module', CONSOLE_ACTOR, { releaseKeys: config.releaseKeys, trustedModuleKeys: config.trustedModuleKeys })
        return await installModulePackageFromFile(ctx, file, fileContents)
      } finally {
        await db.$client.end()
      }
    },
    readFile: async (path) => {
      // A .shade-module directory: manifest.json + files/<sha256hex>, the format `shade-module build` writes.
      const manifestPath = join(path, 'manifest.json')
      const manifest = JSON.parse(await readFileText(manifestPath, 'utf8')) as { format: number, files: { path: string, hash: string }[] }
      if (manifest.format !== 3) throw new Error(`${manifestPath} is not a format 3 server package`)
      const fileContents = new Map<string, Buffer>()
      for (const ref of manifest.files) {
        const content = await readFile(join(path, 'files', ref.hash))
        fileContents.set(ref.path, content)
      }
      return { file: manifest, fileContents }
    },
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
