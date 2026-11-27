/**
 * Checks plugins under development: each folder's `plugin.ts` is imported as SHADE_DEV_PLUGINS imports it, and its
 * manifest checked as the loader checks a plugin before it runs (`pluginProblems`, then each feature part's checks of
 * its files). For a plugin's developer, and Shade Desk's plugins page, to see every problem at once instead of a site
 * that fails to start. It loads nothing into an instance and needs no database.
 *
 * Usage (from the repository root or apps/api; in a container: `node console/plugin.mjs`):
 *   plugin check [<folder>…] [--json]
 *
 * Without folders it checks those SHADE_DEV_PLUGINS names. One line per problem, or with `--json` one object on stdout:
 * `{ ok, plugins: [{ folder, name, problems }] }`; `name` is null when the folder's plugin could not be imported, and
 * `problems` then says why.
 *
 * Exit code: 0 no plugin has a problem, 1 one has, or the usage was wrong.
 */
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { configureLog } from '@shadestack/core/services'
import { folderProblems, loadDevPlugins, pluginProblems, type DevPlugin } from '@shadestack/core/plugins'
import { loadConfig } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'

const USAGE = 'usage: plugin check [<folder>…] [--json]'

export interface CheckedPlugin {
  folder: string
  name: string | null
  problems: string[]
}

/** One folder's plugin, checked; a plugin that cannot be imported is its one problem. */
export async function checkPluginFolder(folder: string, load: (folder: string) => Promise<DevPlugin> = async dir => (await loadDevPlugins([dir]))[0]!): Promise<CheckedPlugin> {
  let loaded: DevPlugin
  try {
    loaded = await load(folder)
  } catch (error) {
    return { folder, name: null, problems: [(error as Error).message] }
  }
  const { plugin, dir } = loaded
  return { folder, name: plugin.name, problems: [...pluginProblems(plugin), ...folderProblems(plugin, dir)] }
}

export interface PluginDeps {
  /** The folders SHADE_DEV_PLUGINS names, read only when no folder is given. */
  linked: () => string[]
  check: (folder: string) => Promise<CheckedPlugin>
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runPlugin(argv: string[], deps: PluginDeps): Promise<number> {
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
  const plugins: CheckedPlugin[] = []
  for (const folder of folders) plugins.push(await deps.check(folder))
  const ok = plugins.every(each => !each.problems.length)
  if (values.json) {
    deps.out(JSON.stringify({ ok, plugins }))
  } else if (!folders.length) {
    deps.out('No plugin to check: give its folder, or set SHADE_DEV_PLUGINS.')
  } else {
    for (const each of plugins) {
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
  return runPlugin(argv, {
    linked: () => loadConfig().devPlugins,
    check: folder => checkPluginFolder(folder),
    out: line => console.log(line),
    err: line => console.error(line)
  })
}

// Run only when executed directly (the source or the bundled console/plugin.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
