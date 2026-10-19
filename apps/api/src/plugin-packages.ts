import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { unlistedAbilities, unlistedAdminPlaces } from '@shadecms/shade/core'
import { describeAbilities, hasAbilities, type DevPlugin, type ShadePlugin } from '@shadecms/shade/plugins'
import { hasAdminPlaces, type PluginPackageFile, type PluginPackageLeftOut } from '@shadecms/shade/schema'
import { deprecationWarningsOf, SDK_CONTRACT, type SdkContract } from '@shadecms/plugin-sdk/contract'

/*
 * Installed plugin packages at start (decision 0044): each is unpacked into `<root>/<name>@<version>/` (the folder
 * is emptied first, so a removed or updated package leaves nothing behind) and its plugin.mjs imported. The module
 * hooks (plugin-modules.ts) give it the API's own SDK, zod and drizzle. Package paths were checked to stay inside the
 * package (PluginPackageFile), so unpacking never writes outside its folder.
 */

/** Writes every package's files into its own folder under `root`; returns them with their folder. */
export function unpackPluginPackages(packages: readonly PluginPackageFile[], root: string): { pkg: PluginPackageFile, dir: string }[] {
  rmSync(root, { recursive: true, force: true })
  return packages.map((pkg) => {
    const dir = join(root, `${pkg.name}@${pkg.version}`)
    for (const [path, contents] of Object.entries(pkg.files)) {
      const file = join(dir, ...path.split('/'))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, contents)
    }
    return { pkg, dir }
  })
}

/**
 * Imports each unpacked package's plugin.mjs. Throws when its manifest isn't the package it came in (another name or
 * version). A package whose manifest can do more than its signed list of abilities says (decision 0053: what the
 * admin consented to), or shows in more places of the admin than its signed list says (decision 0056: what the
 * consent screen showed), is refused: left out with the reason, like a package whose signature no longer checks out.
 */
export async function importPluginPackages(unpacked: readonly { pkg: PluginPackageFile, dir: string }[]): Promise<{ loaded: (DevPlugin & { pkg: PluginPackageFile })[], refused: ({ name: string } & PluginPackageLeftOut)[] }> {
  const loaded: (DevPlugin & { pkg: PluginPackageFile })[] = []
  const refused: ({ name: string } & PluginPackageLeftOut)[] = []
  for (const { pkg, dir } of unpacked) {
    const plugin = ((await import(pathToFileURL(join(dir, 'plugin.mjs')).href)) as { default?: ShadePlugin }).default
    if (!plugin || plugin.name !== pkg.name || plugin.version !== pkg.version) {
      throw new Error(`The ${pkg.name} ${pkg.version} package's plugin.mjs is not that plugin`)
    }
    const unlisted = unlistedAbilities(plugin, pkg)
    if (hasAbilities(unlisted)) {
      refused.push({ name: pkg.name, version: pkg.version, reason: 'abilities', detail: `its plugin.mjs can do what its signed abilities do not list (${describeAbilities(unlisted)}); build and sign it again with shade-plugin build` })
      continue
    }
    const places = unlistedAdminPlaces(plugin, pkg)
    if (hasAdminPlaces(places)) {
      const listed = (Object.entries(places) as [string, string[]][]).map(([kind, names]) => `${kind}: ${names.join(', ')}`).join('; ')
      refused.push({ name: pkg.name, version: pkg.version, reason: 'abilities', detail: `its plugin.mjs shows in places of the admin its signed list does not name (${listed}); build and sign it again with shade-plugin build` })
      continue
    }
    loaded.push({ plugin, dir, pkg })
  }
  return { loaded, refused }
}

/**
 * What the plugins loaded at start use that the SDK's contract deprecates (decision 0057), as warnings naming each
 * plugin: the parts its manifest sets, and for a package the SDK's names its plugin.mjs imports. The API logs them; a
 * deprecated name keeps working for at least one minor version, so the plugin's maker has time to move.
 */
export function pluginDeprecationWarnings(plugins: readonly { plugin: ShadePlugin, pkg?: PluginPackageFile }[], contract: SdkContract = SDK_CONTRACT): string[] {
  return plugins.flatMap(({ plugin, pkg }) => deprecationWarningsOf(plugin, pkg?.files['plugin.mjs'], contract))
}
