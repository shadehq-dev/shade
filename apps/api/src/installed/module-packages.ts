import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describeUnlisted, hasUnlistedCapabilities, unlistedDashPlaces, unlistedCapabilities, type LoadedModulePackage } from '@shadestack/core/services'
import { requiredModules, type ShadeModule } from '@shadestack/core/installed'
import { hasDashPlaces, type ModulePackageFile, type ModulePackageLeftOut, type ResolvedModulePackage } from '@shadestack/core/schema'
import { deprecationWarningsOf, experimentalNoticeOf, SDK_CONTRACT, type SdkContract } from '@shadestack/module-sdk/contract'

/*
 * Server packages at start (decision 0011): each is unpacked into `<root>/<name>@<version>/` (the folder
 * is emptied first, so a removed or updated package leaves nothing behind) and its module.mjs imported. The module
 * hooks (package-imports.ts) give it the API's own SDK, zod and drizzle. Package paths were checked to stay inside the
 * package (ModulePackageFile), so unpacking never writes outside its folder.
 */

/** Writes every resolved package's files into its own folder under `root`; returns them with their folder and files. */
export function unpackModulePackages(packages: readonly ResolvedModulePackage[], root: string): { pkg: ModulePackageFile, dir: string, files: Record<string, Buffer> }[] {
  rmSync(root, { recursive: true, force: true })
  return packages.map(({ pkg, files }) => {
    const dir = join(root, `${pkg.name}@${pkg.version}`)
    for (const [path, content] of Object.entries(files)) {
      const file = join(dir, ...path.split('/'))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, content)
    }
    return { pkg, dir, files }
  })
}

/**
 * Imports each unpacked package's module.mjs. One that throws when imported (an error at its top level, or a name the
 * SDK no longer exports) or whose manifest isn't the package it came in (another name or version) is left out with the
 * reason `load`: one broken package never keeps the others, or the API, from starting.
 * A package whose manifest needs more than its signed capabilities and uses say (decision 0011: what the
 * admin consented to; `unlistedCapabilities`), or shows in more places of the admin than its signed list says (decision
 * 0012: what the consent screen showed), is refused: left out with the reason `capabilities`, like a package whose
 * signature no longer checks out.
 * So is one whose manifest requires other modules than its signed `requires` says (decision 0012): the consent named
 * those, and installing checked them and the shared collections it uses against them; and one whose `contractAfter`
 * differs from its signed one (reason `contract`): installing checked those.
 */
export async function importModulePackages(unpacked: readonly { pkg: ModulePackageFile, dir: string, files: Record<string, Buffer> }[]): Promise<{ loaded: LoadedModulePackage[], refused: ({ name: string } & ModulePackageLeftOut)[] }> {
  const loaded: LoadedModulePackage[] = []
  const refused: ({ name: string } & ModulePackageLeftOut)[] = []
  for (const { pkg, dir, files } of unpacked ) {
    let plugin: ShadeModule | undefined
    try {
      plugin = ((await import(pathToFileURL(join(dir, 'module.mjs')).href)) as { default?: ShadeModule }).default
    } catch (error) {
      refused.push({ name: pkg.name, version: pkg.version, reason: 'load', detail: `its module.mjs failed to load (${error instanceof Error ? `${error.name}: ${error.message}` : String(error)})` })
      continue
    }
    if (!plugin || plugin.name !== pkg.name || plugin.version !== pkg.version) {
      refused.push({ name: pkg.name, version: pkg.version, reason: 'load', detail: `its module.mjs is not the ${pkg.name} plugin ${pkg.version}` })
      continue
    }
    const unlisted = unlistedCapabilities(plugin, pkg)
    if (hasUnlistedCapabilities(unlisted)) {
      refused.push({ name: pkg.name, version: pkg.version, reason: 'capabilities', detail: `its module.mjs needs what its signed capabilities do not declare (${describeUnlisted(unlisted)}); build and sign it again with shade-module build` })
      continue
    }
    const places = unlistedDashPlaces(plugin, pkg)
    if (hasDashPlaces(places)) {
      const listed = (Object.entries(places) as [string, string[]][]).map(([kind, names]) => `${kind}: ${names.join(', ')}`).join('; ')
      refused.push({ name: pkg.name, version: pkg.version, reason: 'capabilities', detail: `its module.mjs shows in places of the admin its signed list does not name (${listed}); build and sign it again with shade-module build` })
      continue
    }
    const requires = requirementsText(requiredModules(plugin))
    const signed = requirementsText(requiredModules({ requires: pkg.requires }))
    if (requires !== signed) {
      refused.push({ name: pkg.name, version: pkg.version, reason: 'requires', detail: `its module.mjs requires ${requires || 'no modules'}, its signed package ${signed || 'none'}; build and sign it again with shade-module build` })
      continue
    }
    const marks = marksText(plugin.contractAfter)
    const signedMarks = marksText(pkg.contractAfter)
    if (marks !== signedMarks) {
      refused.push({ name: pkg.name, version: pkg.version, reason: 'contract', detail: `its module.mjs must find ${marks || 'no data migrations'} done, its signed package ${signedMarks || 'none'}; build and sign it again with shade-module build` })
      continue
    }
    loaded.push({ plugin, dir, pkg, files })
  }
  return { loaded, refused }
}

/** `contractAfter` marks as `prices 2, stock 1`, by name: two lists are the same when these are. */
function marksText(marks: Readonly<Record<string, number>> | undefined): string {
  return Object.keys(marks ?? {}).sort().map(name => `${name} ${marks![name]}`).join(', ')
}

/** Required modules as `a ^1.0.0, b ~2.1.0`, by name: two lists are the same when these are. */
function requirementsText(requires: Record<string, string>): string {
  return Object.keys(requires).sort().map(name => `${name} ${requires[name]}`).join(', ')
}

/**
 * What the modules loaded at start use that the SDK's contract deprecates (decision 0012), as warnings naming each
 * module: the parts its manifest sets, and for a package the SDK's names its module.mjs imports. The API logs them; a
 * deprecated name keeps working for at least one minor version, so the module's maker has time to move.
 */
export function moduleDeprecationWarnings(plugins: readonly { plugin: ShadeModule, pkg?: ModulePackageFile, files?: Record<string, Buffer> }[], contract: SdkContract = SDK_CONTRACT): string[] {
  return plugins.flatMap(({ plugin, files }) => deprecationWarningsOf(plugin, files?.['module.mjs']?.toString('utf8'), contract))
}

/**
 * The experimental manifest parts the modules loaded at start set (decision 0012 point 6), one notice per module that
 * sets any. The API logs them: the parts work, but may change in a minor version of SHADE.
 */
export function moduleExperimentalNotices(plugins: readonly { plugin: ShadeModule }[], contract: SdkContract = SDK_CONTRACT): string[] {
  return plugins.flatMap(({ plugin }) => experimentalNoticeOf(plugin, contract) ?? [])
}
