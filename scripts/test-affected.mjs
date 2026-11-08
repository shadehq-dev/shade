// Only what a branch changed, and what depends on it (pnpm's own filter, no other tool):
//
//   pnpm test:affected [--base <git ref>] [test|typecheck]   → default: test, against origin/main
//
// Each package's `test` script runs its own tests (scripts/test-package.mjs), so `pnpm --filter "...[origin/main]" test`
// runs the tests of the packages changed since origin/main and of every package that depends on them. A change at the
// root (vitest.config.ts, the test setup, tsconfig.base.json, pnpm-lock.yaml, the scripts) reaches every package, and
// the root's own `test` is the full run: then this runs `pnpm test` (or `pnpm typecheck`) alone, never both.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The root package's name (package.json), which pnpm's filter selects when a file outside every package changed. */
export const ROOT_PACKAGE = 'shade'
const SCRIPTS = ['test', 'typecheck']

/** The options from the arguments: the script (`test` or `typecheck`) and the git ref to compare with. */
export function affectedOptions(args) {
  let base = 'origin/main'
  let script = 'test'
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base') {
      base = args[++i]
      if (!base || base.startsWith('-')) throw new Error('--base needs a git ref')
    } else if (SCRIPTS.includes(args[i])) script = args[i]
    else throw new Error(`Unknown argument ${args[i]}: use [--base <git ref>] [${SCRIPTS.join('|')}]`)
  }
  return { base, script }
}

/** pnpm's arguments: the full run when the root changed, else the changed packages and their dependents. */
export function affectedCommand({ base, script, rootChanged }) {
  return rootChanged ? [script] : ['--filter', `...[${base}]`, script]
}

/** Runs pnpm: the one running this script, else the one on the path. */
function pnpm(args, options) {
  const execPath = process.env.npm_execpath
  if (execPath && /pnpm/i.test(execPath)) {
    return /\.[cm]?js$/.test(execPath) ? spawnSync(process.execPath, [execPath, ...args], options) : spawnSync(execPath, args, options)
  }
  return spawnSync('pnpm', args, { ...options, shell: process.platform === 'win32' })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { base, script } = affectedOptions(process.argv.slice(2))
    const changed = pnpm(['--filter', `${ROOT_PACKAGE}[${base}]`, 'ls', '--depth', '-1', '--json'], { cwd: root, encoding: 'utf8' })
    if (changed.status !== 0) throw new Error(`pnpm could not compare with ${base}:\n${changed.stderr}`)
    const rootChanged = (JSON.parse(changed.stdout || '[]')).length > 0
    const args = affectedCommand({ base, script, rootChanged })
    console.info(rootChanged ? `The root changed since ${base}: the full run, pnpm ${args.join(' ')}` : `pnpm ${args.join(' ')}`)
    process.exitCode = pnpm(args, { cwd: root, stdio: 'inherit' }).status ?? 1
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
