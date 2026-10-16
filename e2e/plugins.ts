import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ServiceContext } from '@shadecms/shade/core'
import { tables, type Database } from '@shadecms/shade/db'
import { loadDevPlugins, type ShadePlugin } from '@shadecms/shade/plugins'
import type { PluginPackageFile } from '@shadecms/shade/schema'
import { generatePluginKeys } from '../shade/features/plugin-manager/server/signatures'
import { buildPluginPackage, signPluginPackage } from '../shade/plugin-sdk/tools/package'

/*
 * A plugin's own browser tests (decision 0044): SHADE's test instance with the plugin installed as a package, as a
 * client's instance would have it. A plugin repository points its Playwright config at this harness
 * (`pluginE2eConfig`, `pluginSiteE2eConfig` in plugin-config.ts), which sets SHADE_E2E_PLUGINS to its folder. Each
 * folder is packaged with `shade-plugin build`, signed with a key made for this run (and trusted by it only), and
 * stored as installed before the API starts.
 */

export interface E2ePlugin {
  dir: string
  plugin: ShadePlugin
  pkg: PluginPackageFile
}

/** The plugin folders to install, from SHADE_E2E_PLUGINS (comma-separated). */
export function e2ePluginFolders(): string[] {
  return (process.env.SHADE_E2E_PLUGINS ?? '').split(',').map(part => part.trim()).filter(Boolean).map(part => resolve(part))
}

/** Packages and signs every folder; returns them with the key to trust (`<name>=<public key>`), or null for none. */
export async function packE2ePlugins(): Promise<{ plugins: E2ePlugin[], trustedKey: string | null }> {
  const folders = e2ePluginFolders()
  if (!folders.length) return { plugins: [], trustedKey: null }
  const keys = generatePluginKeys()
  const loaded = await loadDevPlugins(folders)
  const plugins: E2ePlugin[] = []
  for (const { plugin, dir } of loaded) {
    plugins.push({ dir, plugin, pkg: signPluginPackage(await buildPluginPackage(dir), keys.privateKeyPem, 'shade-e2e-plugins') })
    console.info(`[e2e] installing the ${plugin.name} ${plugin.version} package from ${dir}`)
  }
  return { plugins, trustedKey: `shade-e2e-plugins=${keys.publicKey}` }
}

/** Stores the packages as installed; switched off, as after installing (a test or seed switches a plugin on). */
export async function installE2ePlugins(db: Database, plugins: readonly E2ePlugin[]): Promise<void> {
  for (const { pkg } of plugins) {
    await db.insert(tables.pluginPackages).values({ name: pkg.name, version: pkg.version, package: pkg as unknown as Record<string, unknown>, signedBy: 'shade-e2e-plugins' })
  }
}

/**
 * The site tests' seed of each plugin: `e2e/site-seed.ts` in its folder, `export async function seedSite(ctx)`.
 * It runs before the API starts, so with core's tables only (the plugin's own are made when the API loads it); it
 * may switch its plugin on (`tables.plugins`) and put its blocks on pages. The plugin's blocks and data sources are
 * registered first, so pages with them validate.
 */
export async function seedE2ePluginSites(ctx: ServiceContext, plugins: readonly E2ePlugin[], register: (plugin: ShadePlugin) => void): Promise<void> {
  for (const { dir, plugin } of plugins) {
    register(plugin)
    const file = join(dir, 'e2e', 'site-seed.ts')
    if (!existsSync(file)) continue
    const { seedSite } = await import(pathToFileURL(file).href) as { seedSite?: (ctx: ServiceContext) => Promise<void> }
    await seedSite?.(ctx)
  }
}
