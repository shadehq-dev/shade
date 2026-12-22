import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ServiceContext } from '@shadestack/core/services'
import type { Database } from '@shadestack/core/db'
import * as tables from '@shadestack/core/testing'
import { loadDevModules, loadModules, type ShadeModule } from '@shadestack/core/installed'
import type { ModulePackageFile } from '@shadestack/core/schema'
import { generateModuleKeys } from '../shade/modules/packages/packages/server/signatures.ts'
import { buildModulePackage, signModulePackage } from '../shade/module-sdk/tools/package.ts'

/*
 * Modules in the browser tests' instances (decision 0011), installed as packages as a client's instance has them:
 * - a module's own browser tests: its repository points its Playwright config at this harness
 *   (`moduleE2eConfig`, `moduleSiteE2eConfig` in module-config.ts), which sets SHADE_E2E_MODULES to its folder;
 * - core's fixture modules the site tests need (test-consent), and those core's own browser tests install
 *   (account-probe, event-probe, slot-probe, process-probe, backfill-probe, webhook-probe; e2e/server.ts).
 * Each folder is packaged with `shade-module build`, signed with a key made for this run (and trusted by it only),
 * and stored as installed before the API starts.
 */

export interface E2eModule {
  dir: string
  module: ShadeModule
  pkg: ModulePackageFile
  /** Path inside the module's folder → the file's bytes (format 3: stored in module_package_files). */
  files: Map<string, Buffer>
}

/** The module folders to install, from SHADE_E2E_MODULES (comma-separated). */
export function e2eModuleFolders(): string[] {
  return (process.env.SHADE_E2E_MODULES ?? '').split(',').map(part => part.trim()).filter(Boolean).map(part => resolve(part))
}

/**
 * Packages and signs SHADE_E2E_MODULES' folders and `extra` ones; returns them with the key to trust
 * (`<name>=<public key>`), or null for none.
 */
export async function packE2eModules(extra: readonly string[] = []): Promise<{ modules: E2eModule[], trustedKey: string | null }> {
  const folders = [...extra, ...e2eModuleFolders()]
  if (!folders.length) return { modules: [], trustedKey: null }
  const keys = generateModuleKeys()
  const modules: E2eModule[] = []
  for (const { plugin, dir } of await loadDevModules(folders)) {
    const { manifest, files } = await buildModulePackage(dir)
    modules.push({ dir, module: plugin, pkg: signModulePackage(manifest, keys.privateKeyPem, 'shade-e2e-modules'), files })
    console.info(`[e2e] installing the ${plugin.name} ${plugin.version} package from ${dir}`)
  }
  return { modules, trustedKey: `shade-e2e-modules=${keys.publicKey}` }
}

/**
 * Registers the modules in this process as the API will (data sources, actions, their collections' tables),
 * so a seed can put their collections' entries in. Nothing is migrated here.
 */
export async function registerE2eModules(modules: readonly E2eModule[]): Promise<void> {
  if (!modules.length) return
  await loadModules(modules.map(({ module }) => module), {
    // Only migrating would use it.
    db: undefined as unknown as Database,
    migrate: false,
    moduleDirs: Object.fromEntries(modules.map(({ module, dir }) => [module.name, dir]))
  })
}

/**
 * Stores the packages as installed: switched off, as after installing (a test switches it on), or `enabled` (all of
 * them, or those it says yes to).
 */
export async function installE2eModules(db: Database, modules: readonly E2eModule[], options: { enabled?: boolean | ((name: string) => boolean) } = {}): Promise<void> {
  for (const { pkg, files } of modules) {
    // Store each file's bytes in module_package_files, keyed by content hash (format 3).
    for (const ref of pkg.files) {
      const content = files.get(ref.path)
      if (!content) throw new Error(`E2E module ${pkg.name}: file ${ref.path} is missing from the build`)
      await db.insert(tables.modulePackageFiles).values({ hash: ref.hash, content, size: content.length }).onConflictDoNothing()
    }
    await db.insert(tables.modulePackages).values({ name: pkg.name, version: pkg.version, package: pkg as unknown as Record<string, unknown>, signedBy: 'shade-e2e-modules' })
    const enabled = typeof options.enabled === 'function' ? options.enabled(pkg.name) : options.enabled
    if (enabled) await db.insert(tables.modules).values({ name: pkg.name, enabled: true, settings: {} })
  }
}

/**
 * The site tests' content of each module: `e2e/site-seed.ts` in its folder, `export async function seedSite(ctx)`.
 * It runs once the API has loaded the modules, so their tables exist; the module is on (its settings may be updated
 * in `tables.modules`). Everything is seeded before the site is built. Then each one's optional
 * `seedSiteLast(ctx)`, once every module's `seedSite` ran: for what is built from the others' content (the pages of
 * starters with a pick, which need their items published first, decision 0012 point 26).
 */
export async function seedE2eModuleSites(ctx: ServiceContext, modules: readonly E2eModule[]): Promise<void> {
  type Seed = { seedSite?: (ctx: ServiceContext) => Promise<void>, seedSiteLast?: (ctx: ServiceContext) => Promise<void> }
  const seeds: Seed[] = []
  for (const { dir } of modules) {
    const file = join(dir, 'e2e', 'site-seed.ts')
    if (!existsSync(file)) continue
    const seed = await import(pathToFileURL(file).href) as Seed
    seeds.push(seed)
    await seed.seedSite?.(ctx)
  }
  for (const seed of seeds) await seed.seedSiteLast?.(ctx)
}
