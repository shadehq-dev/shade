import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ServiceContext } from '@shadestack/core/services'
import type { Database } from '@shadestack/core/db'
import * as tables from '@shadestack/core/testing'
import { loadDevPlugins, loadPlugins, type ShadePlugin } from '@shadestack/core/plugins'
import type { PluginPackageFile } from '@shadestack/core/schema'
import { generatePluginKeys } from '../shade/features/plugin-manager/server/signatures.ts'
import { buildPluginPackage, signPluginPackage } from '../shade/plugin-sdk/tools/package.ts'

/*
 * Plugins in the browser tests' instances (decision 0011), installed as packages as a client's instance has them:
 * - a plugin's own browser tests: its repository points its Playwright config at this harness
 *   (`pluginE2eConfig`, `pluginSiteE2eConfig` in plugin-config.ts), which sets SHADE_E2E_PLUGINS to its folder;
 * - core's fixture plugins the site tests need (test-consent), and those core's own browser tests install
 *   (account-probe, event-probe, slot-probe, process-probe, backfill-probe, webhook-probe; e2e/server.ts).
 * Each folder is packaged with `shade-plugin build`, signed with a key made for this run (and trusted by it only),
 * and stored as installed before the API starts.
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

/**
 * Packages and signs SHADE_E2E_PLUGINS' folders and `extra` ones; returns them with the key to trust
 * (`<name>=<public key>`), or null for none.
 */
export async function packE2ePlugins(extra: readonly string[] = []): Promise<{ plugins: E2ePlugin[], trustedKey: string | null }> {
  const folders = [...extra, ...e2ePluginFolders()]
  if (!folders.length) return { plugins: [], trustedKey: null }
  const keys = generatePluginKeys()
  const plugins: E2ePlugin[] = []
  for (const { plugin, dir } of await loadDevPlugins(folders)) {
    plugins.push({ dir, plugin, pkg: signPluginPackage(await buildPluginPackage(dir), keys.privateKeyPem, 'shade-e2e-plugins') })
    console.info(`[e2e] installing the ${plugin.name} ${plugin.version} package from ${dir}`)
  }
  return { plugins, trustedKey: `shade-e2e-plugins=${keys.publicKey}` }
}

/**
 * Registers the plugins in this process as the API will (data sources, actions, their collections' tables),
 * so a seed can put their collections' entries in. Nothing is migrated here.
 */
export async function registerE2ePlugins(plugins: readonly E2ePlugin[]): Promise<void> {
  if (!plugins.length) return
  await loadPlugins(plugins.map(({ plugin }) => plugin), {
    // Only migrating would use it.
    db: undefined as unknown as Database,
    migrate: false,
    pluginDirs: Object.fromEntries(plugins.map(({ plugin, dir }) => [plugin.name, dir]))
  })
}

/**
 * Stores the packages as installed: switched off, as after installing (a test switches it on), or `enabled` (all of
 * them, or those it says yes to).
 */
export async function installE2ePlugins(db: Database, plugins: readonly E2ePlugin[], options: { enabled?: boolean | ((name: string) => boolean) } = {}): Promise<void> {
  for (const { pkg } of plugins) {
    await db.insert(tables.pluginPackages).values({ name: pkg.name, version: pkg.version, package: pkg as unknown as Record<string, unknown>, signedBy: 'shade-e2e-plugins' })
    const enabled = typeof options.enabled === 'function' ? options.enabled(pkg.name) : options.enabled
    if (enabled) await db.insert(tables.plugins).values({ name: pkg.name, enabled: true, settings: {} })
  }
}

/**
 * The site tests' content of each plugin: `e2e/site-seed.ts` in its folder, `export async function seedSite(ctx)`.
 * It runs once the API has loaded the plugins, so their tables exist; the plugin is on (its settings may be updated
 * in `tables.plugins`). Everything is seeded before the site is built. Then each one's optional
 * `seedSiteLast(ctx)`, once every plugin's `seedSite` ran: for what is built from the others' content (the pages of
 * starters with a pick, which need their items published first, decision 0012 point 26).
 */
export async function seedE2ePluginSites(ctx: ServiceContext, plugins: readonly E2ePlugin[]): Promise<void> {
  type Seed = { seedSite?: (ctx: ServiceContext) => Promise<void>, seedSiteLast?: (ctx: ServiceContext) => Promise<void> }
  const seeds: Seed[] = []
  for (const { dir } of plugins) {
    const file = join(dir, 'e2e', 'site-seed.ts')
    if (!existsSync(file)) continue
    const seed = await import(pathToFileURL(file).href) as Seed
    seeds.push(seed)
    await seed.seedSite?.(ctx)
  }
  for (const seed of seeds) await seed.seedSiteLast?.(ctx)
}
