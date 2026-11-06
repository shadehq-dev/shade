import { register } from 'node:module'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SHARED_MODULES } from '@shadestack/core/schema'

/*
 * Server packages (decision 0007) run on the API's own SDK, zod and drizzle (SHARED_MODULES): a package's
 * imports of them resolve to the re-exports in shared-modules/, which the production build emits as separate files
 * sharing their code with server.mjs (scripts/build.mjs). Lives in src/plugins/ with them, and dist/ has them beside
 * server.mjs, so `./shared-modules/` is the same relative path in the source and in dist/.
 */

/** The file in shared-modules/ for a shared specifier: `@shadestack/plugin-sdk/server` → `plugin-sdk-server`. */
export const sharedModuleFile = (specifier: string) => specifier.replace(/^@shadestack\//, '').replaceAll('/', '-')

/**
 * The folder holding `shared-modules/` and `plugin-hooks.mjs`: src/plugins/ in the source, dist/ in the built API. Code
 * splitting may put this file's code in dist/chunks/, one level down.
 */
function apiFolder(base: string): URL {
  const folder = new URL('./', base)
  return folder.pathname.endsWith('/chunks/') ? new URL('../', folder) : folder
}

/** Specifier → URL of the API's own module, in the source (.ts) or the built API (.mjs). */
export function sharedModuleUrls(base: string = import.meta.url): Record<string, string> {
  const extension = base.endsWith('.ts') ? '.ts' : '.mjs'
  return Object.fromEntries(SHARED_MODULES.map(specifier => [specifier, new URL(`shared-modules/${sharedModuleFile(specifier)}${extension}`, apiFolder(base)).href]))
}

let registered = false

/** Registers the hooks once, for packages unpacked under `roots`. */
export function registerPluginModules(roots: readonly string[]): void {
  if (registered) return
  registered = true
  const urls = roots.map(root => pathToFileURL(resolve(root) + sep).href)
  register(new URL('plugin-hooks.mjs', apiFolder(import.meta.url)), { data: { shared: sharedModuleUrls(), roots: urls } })
}
