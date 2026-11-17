// SHADE's `preinstall`: refuses `pnpm install` started inside shade/ when it is the SHADE workspace's submodule (mess
// review, 16 November 2026, 2b). There pnpm would install shade's own workspace (shade/pnpm-workspace.yaml) next to the
// workspace's: a second `shade/node_modules/.pnpm` that breaks the typecheck and the browser tests. An install from
// the workspace's root runs this too and passes, and so does every install of a SHADE checkout on its own (CI too).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** Whether a pnpm workspace file lists `folder` among its packages (`- shade`, quoted or not). */
export function listsPackage(workspaceFile, folder) {
  return new RegExp(`^\\s*-\\s*['"]?${folder}/?['"]?\\s*(#.*)?$`, 'm').test(workspaceFile)
}

/**
 * Why an install started in `startedIn` must not run in the SHADE checkout at `shade`, or null when it may: it may,
 * unless the folder above holds a pnpm workspace that lists this checkout and the install started inside it.
 */
export function installProblem(shade = root, startedIn = process.env.INIT_CWD ?? process.cwd(), read = file => (existsSync(file) ? readFileSync(file, 'utf8') : null)) {
  const parent = dirname(resolve(shade))
  const workspace = read(resolve(parent, 'pnpm-workspace.yaml'))
  const folder = relative(parent, resolve(shade)).replaceAll('\\', '/')
  if (workspace === null || !listsPackage(workspace, folder)) return null
  const inside = relative(resolve(shade), resolve(startedIn))
  if (inside.startsWith('..') || resolve(inside) === inside) return null
  return `SHADE is part of the workspace at ${parent}: install there (cd .. && pnpm install), not inside ${folder}/, which would install a second node_modules that breaks the typecheck and the browser tests.`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problem = installProblem()
  if (problem) {
    console.error(problem)
    process.exitCode = 1
  }
}
