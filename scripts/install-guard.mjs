// SHADE's `preinstall`, and the check `.pnpmfile.cjs` makes: refuses `pnpm install` started inside shade/ when it is the
// SHADE workspace's submodule (mess review, 16 November 2026, 2b). There pnpm would install shade's own workspace
// (shade/pnpm-workspace.yaml) next to the workspace's: a second `shade/node_modules/.pnpm` that breaks the typecheck
// and the browser tests. An install from the workspace's root runs this too and passes, and so does every install of a
// SHADE checkout on its own (CI too).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const readFile = file => (existsSync(file) ? readFileSync(file, 'utf8') : null)

/** Whether a pnpm workspace file lists `folder` among its packages (`- shade`, quoted or not). */
export function listsPackage(workspaceFile, folder) {
  return new RegExp(`^\\s*-\\s*['"]?${folder}/?['"]?\\s*(#.*)?$`, 'm').test(workspaceFile)
}

/** The SHADE checkout's folder as the workspace at `parent` lists it (`shade`). */
const folderIn = (parent, shade) => relative(parent, resolve(shade)).replaceAll('\\', '/')

/** The folder of the pnpm workspace above the SHADE checkout at `shade` that lists it, or null when it stands alone. */
export function workspaceAbove(shade = root, read = readFile) {
  const parent = dirname(resolve(shade))
  const workspace = read(resolve(parent, 'pnpm-workspace.yaml'))
  return workspace !== null && listsPackage(workspace, folderIn(parent, shade)) ? parent : null
}

/** What an install inside the SHADE checkout at `shade`, part of the workspace at `parent`, is told. */
export function insideProblem(shade, parent) {
  const folder = folderIn(parent, shade)
  return `SHADE is part of the workspace at ${parent}: install there (cd .. && pnpm install), not inside ${folder}/, which would install a second node_modules that breaks the typecheck and the browser tests.`
}

/**
 * Why an install started in `startedIn` must not run in the SHADE checkout at `shade`, or null when it may: it may,
 * unless the folder above holds a pnpm workspace that lists this checkout and the install started inside it.
 */
export function installProblem(shade = root, startedIn = process.env.INIT_CWD ?? process.cwd(), read = readFile) {
  const parent = workspaceAbove(shade, read)
  if (parent === null) return null
  const inside = relative(resolve(shade), resolve(startedIn))
  if (inside.startsWith('..') || resolve(inside) === inside) return null
  return insideProblem(shade, parent)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problem = installProblem()
  if (problem) {
    console.error(problem)
    process.exitCode = 1
  }
}
