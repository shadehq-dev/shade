import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
// Every feature's part of the manifest, so the checks and the abilities below see them all.
import '../../exports/plugin-slots'
import { signPluginFile } from '../../features/plugin-manager/server/signatures'
import { adminFilesOf, adminPlacesOf } from '../../features/plugin-manager/shared/admin-parts'
import { PluginPackageFile } from '../../features/plugin-manager/shared/packages'
import { pluginAbilities } from '../../platform/plugins/abilities'
import type { ShadePlugin } from '../../platform/plugins/define'
import { requiredPlugins } from '../../platform/plugins/requires'
import { validatePlugin } from '../../platform/plugins/loader'
import { SHADE_VERSION } from '../../platform/version'
import { compileAdminPages } from './admin'
import { deprecatedHostNamesIn, deprecatedUses, deprecationWarning, deprecationWarningsOf, SDK_CONTRACT, type SdkContract } from '../contract'

/*
 * Packaging a plugin (decision 0044, roadmap 15.1): one file an instance installs, `<name>-<version>.shade-plugin.json`.
 * Its `files` mirror the plugin's folder, so installing is unpacking them: `plugin.mjs` (the manifest and server code,
 * bundled into one ES module), the migrations, the admin pages compiled for the admin to load at runtime
 * (`admin-dist/`, tools/admin.ts: its pages, and its dashboard widgets, entry panels and settings sections, decision 0056)
 * with the admin texts, and the site and shared parts as sources, which the site build
 * compiles with the site (roadmap 15.3). Next to them, `abilities`: what the plugin can do beyond the admin, for the
 * consent screen (decision 0053), and `adminPlaces`: where it shows in the admin besides its pages, for information
 * there (decision 0056). Signed like the files of decision 0040: Ed25519 over the canonical JSON without its
 * signature.
 */

/** A package as `PluginPackageFile` (plugin-manager/shared/packages.ts) describes it. */
export type PluginPackage = PluginPackageFile

/**
 * Left out of the bundle: the modules the instance shares (SHARED_MODULES), and any other module of those libraries,
 * so a plugin never bundles a second copy of them (installing then refuses an import the instance doesn't share).
 */
const EXTERNAL = ['@shadestack/plugin-sdk/*', 'zod', 'zod/*', 'drizzle-orm', 'drizzle-orm/*']

/** Never packaged: tests, dependencies and local data. */
const SKIPPED = /(^|\/)(node_modules|\.data)(\/|$)|\.test\.tsx?$/

/** Every file under `folder`, as paths relative to `root` with forward slashes. */
function filesUnder(root: string, folder: string): string[] {
  const dir = join(root, folder)
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map(path => relative(root, join(dir, path)).split(sep).join('/'))
    .filter(path => !SKIPPED.test(path) && statSync(join(root, path)).isFile())
    .sort()
}

/**
 * The plugin's own source files the server bundle was made of (not its dependencies) that read `process.env`. A
 * plugin's secrets are settings (`settings.secrets`): an admin fills them in on the Plugins screen, and SHADE stores
 * them encrypted and hands them to the plugin's code (`getPluginSettings`). Environment variables are the instance's,
 * set by whoever runs it, never a plugin's.
 */
export function environmentReaders(dir: string, inputs: readonly string[]): string[] {
  return inputs
    .map(input => resolve(input))
    .filter(path => path.startsWith(dir + sep) && !path.includes(`${sep}node_modules${sep}`))
    .filter(path => /\bprocess\s*\.\s*env\b|\bprocess\s*\[\s*['"]env['"]\s*\]/.test(readFileSync(path, 'utf8')))
    .map(path => relative(dir, path).split(sep).join('/'))
}

/**
 * Builds the package from a plugin's folder (the one holding `plugin.ts`). Refuses a plugin that doesn't say which
 * SHADE versions it works with, one `validatePlugin` refuses (collections without their generated tables among
 * them), and one whose own server code reads environment variables (`environmentReaders`).
 */
export interface BuildOptions {
  /**
   * Told each warning, such as a deprecated name of the SDK the plugin uses (decision 0057): the manifest's parts, the
   * SDK's names its server code imports, the admin host's names its screens use. The build goes on.
   */
  onWarning?: (message: string) => void
  /** The contract the warnings come from; SHADE's own unless a test gives another. */
  contract?: SdkContract
}

export async function buildPluginPackage(folder: string, options: BuildOptions = {}): Promise<PluginPackage> {
  const dir = resolve(folder)
  const entry = join(dir, 'plugin.ts')
  if (!existsSync(entry)) throw new Error(`No plugin.ts in ${dir}`)
  const plugin = ((await import(pathToFileURL(entry).href)) as { default?: ShadePlugin }).default
  if (!plugin?.name) throw new Error(`${entry} has no plugin as its default export (definePlugin)`)
  if (!plugin.shade) throw new Error(`Plugin "${plugin.name}" must say which SHADE versions it works with (shade: '^${SHADE_VERSION}')`)
  validatePlugin(plugin)

  const bundled = await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
    legalComments: 'none',
    metafile: true,
    external: [...EXTERNAL, 'node:*']
  })
  const readers = environmentReaders(dir, Object.keys(bundled.metafile.inputs))
  if (readers.length) {
    throw new Error(`Plugin "${plugin.name}" reads environment variables (${readers.join(', ')}). Declare its secrets as settings (settings.secrets): admins fill them in on the Plugins screen and SHADE stores them encrypted; getPluginSettings(ctx, name) gives them to the plugin.`)
  }
  const files: Record<string, string> = { 'plugin.mjs': bundled.outputFiles[0]!.text, ...await compileAdminPages(dir, plugin.name, adminFilesOf(plugin.admin)) }
  for (const folder of [plugin.db?.migrationsFolder, plugin.admin?.locales, 'site', 'shared']) {
    if (!folder) continue
    for (const path of filesUnder(dir, folder)) files[path] = readFileSync(join(dir, path), 'utf8')
  }
  for (const warning of buildWarnings(dir, plugin, files['plugin.mjs']!, options.contract ?? SDK_CONTRACT)) options.onWarning?.(warning)
  // What the instance will check on install, checked here first (paths inside the folder, plugin.mjs present).
  // What it can do beyond the admin, for the consent screen; signed with the rest, and checked again when it loads.
  const abilities = pluginAbilities(plugin)
  const adminPlaces = adminPlacesOf(plugin.admin)
  const requires = requiredPlugins(plugin)
  return PluginPackageFile.parse({ format: 2, name: plugin.name, version: plugin.version, shade: plugin.shade, description: plugin.description, ...(Object.keys(requires).length ? { requires } : {}), abilities, adminPlaces, files })
}

/**
 * The deprecated names a plugin uses (decision 0057), as warnings naming it: its manifest's parts and the SDK's names
 * its bundled server code imports (as the API warns when it loads the package), and the admin host's names its admin
 * folder and screens mention, which the compiled screens no longer show.
 */
function buildWarnings(dir: string, plugin: ShadePlugin, code: string, contract: SdkContract): string[] {
  const sources = new Set([...filesUnder(dir, 'admin'), ...adminFilesOf(plugin.admin)].filter(path => /\.(vue|ts|js|mjs)$/.test(path)))
  const host: Record<string, string[]> = {}
  for (const path of sources) {
    const file = join(dir, path)
    if (!existsSync(file)) continue
    for (const [entry, names] of Object.entries(deprecatedHostNamesIn(readFileSync(file, 'utf8'), contract))) host[entry] = [...host[entry] ?? [], ...names]
  }
  return [...deprecationWarningsOf(plugin, code, contract), ...deprecatedUses(host, contract).map(use => deprecationWarning(plugin.name, use))]
}

/** The file name a package is written under. */
export const packageFileName = (pkg: Pick<PluginPackage, 'name' | 'version'>) => `${pkg.name}-${pkg.version}.shade-plugin.json`

/** Signs a package with a private key (PEM) under the key's name; an earlier signature is replaced. */
export function signPluginPackage(pkg: PluginPackage, privateKeyPem: string, keyName: string): PluginPackage {
  return signPluginFile(pkg as unknown as Record<string, unknown>, privateKeyPem, keyName) as unknown as PluginPackage
}
