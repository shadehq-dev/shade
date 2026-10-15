import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DevPlugin, ShadePlugin } from '@shadecms/shade/plugins'
import type { PluginPackageFile } from '@shadecms/shade/schema'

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
 * version), or when it has collections, whose tables only come with a later step (roadmap 15.5).
 */
export async function importPluginPackages(unpacked: readonly { pkg: PluginPackageFile, dir: string }[]): Promise<DevPlugin[]> {
  const loaded: DevPlugin[] = []
  for (const { pkg, dir } of unpacked) {
    const plugin = ((await import(pathToFileURL(join(dir, 'plugin.mjs')).href)) as { default?: ShadePlugin }).default
    if (!plugin || plugin.name !== pkg.name || plugin.version !== pkg.version) {
      throw new Error(`The ${pkg.name} ${pkg.version} package's plugin.mjs is not that plugin`)
    }
    if (plugin.collections?.length) throw new Error(`The ${pkg.name} package has collections, which installed packages can't have yet`)
    loaded.push({ plugin, dir })
  }
  return loaded
}
