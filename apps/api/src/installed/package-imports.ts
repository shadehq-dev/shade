import { registerHooks } from 'node:module'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SHARED_MODULES } from '@shadestack/core/schema'

/*
 * Server packages (decision 0011) run on the API's own SDK, zod and drizzle (SHARED_MODULES): a package's
 * imports of them resolve to the re-exports in shared-modules/, which the production build emits as separate files
 * sharing their code with server.mjs (scripts/build.mjs). Lives in src/installed/ with them, and dist/ has them beside
 * server.mjs, so `./shared-modules/` is the same relative path in the source and in dist/.
 *
 * The SDK's entries for tests only (`testing`, `test-database`, decision 0009) never load for a package: they make what
 * only SHADE makes on an instance (a user route's context, a module's context). `shade-module build` and the install
 * refuse a package that names them; the hook refuses the import or `require` however it is written (a name put
 * together at run time, or a path to the file built from a shared module's address).
 */

/** The file in shared-modules/ for a shared specifier: `@shadestack/module-sdk/server` → `module-sdk-server`. */
export const sharedModuleFile = (specifier: string) => specifier.replace(/^@shadestack\//, '').replaceAll('/', '-')

/**
 * The folder holding `shared-modules/`: src/installed/ in the source, dist/ in the built API (/app in the image). Code
 * splitting puts this file's code in dist/chunks/, one level down. The console commands that load modules are built
 * with the server and import it from there; `console/` is a safeguard, should a module-loading command ever be built
 * on its own (its code inlined in dist/console/<name>.mjs): also one level down.
 */
function apiFolder(base: string): URL {
  const folder = new URL('./', base)
  return /\/(?:chunks|console)\/$/.test(folder.pathname) ? new URL('../', folder) : folder
}

/** Specifier → URL of the API's own module, in the source (.ts) or the built API (.mjs). */
export function sharedModuleUrls(base: string = import.meta.url): Record<string, string> {
  const extension = base.endsWith('.ts') ? '.ts' : '.mjs'
  return Object.fromEntries(SHARED_MODULES.map(specifier => [specifier, new URL(`shared-modules/${sharedModuleFile(specifier)}${extension}`, apiFolder(base)).href]))
}

/** The SDK's entries for tests only, with or without a file extension. */
const TEST_ENTRY = /^@shadestack\/module-sdk\/(?:testing|test-database)(?:\.[cm]?[jt]s)?$/
/** The files of those entries, however a package reaches them (by name, or a path built from a module's address). */
const TEST_FILE = /\/module-sdk\/(?:testing|test-database)\.[cm]?[jt]s$/

const refusal = (specifier: string) => new Error(`A server package may not import ${specifier}: the SDK's testing entries are for tests only`)

let registered = false

/**
 * Registers the resolve hook once, for packages unpacked under `roots`: in this thread, for `import` and `require`
 * alike (`module.registerHooks`). Only files under those folders are touched; everything else resolves as usual.
 */
export function registerPackageImports(roots: readonly string[]): void {
  if (registered) return
  registered = true
  const shared = sharedModuleUrls()
  const urls = roots.map(root => pathToFileURL(resolve(root) + sep).href)
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const parent = context.parentURL
      const fromPackage = Boolean(parent && urls.some(root => parent.startsWith(root)))
      if (fromPackage && TEST_ENTRY.test(specifier)) throw refusal(specifier)
      const sharedUrl = fromPackage && Object.hasOwn(shared, specifier) ? shared[specifier] : undefined
      if (sharedUrl) return { url: sharedUrl, shortCircuit: true }
      const resolved = nextResolve(specifier, context)
      if (fromPackage && TEST_FILE.test(new URL(resolved.url).pathname)) throw refusal(specifier)
      return resolved
    }
  })
}
