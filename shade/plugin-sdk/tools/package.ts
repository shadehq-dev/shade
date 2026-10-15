import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { signPluginFile } from '../../features/plugin-manager/server/signatures'
import type { ShadePlugin } from '../../platform/plugins/define'
import { validatePlugin } from '../../platform/plugins/loader'
import { SHADE_VERSION } from '../../platform/version'

/*
 * Packaging a plugin (decision 0044, roadmap 15.1): one file an instance installs, `<name>-<version>.shade-plugin.json`.
 * Its `files` mirror the plugin's folder, so installing is unpacking them: `plugin.mjs` (the manifest and server code,
 * bundled into one ES module), the migrations, and the admin and site parts with their texts. Admin screens are
 * compiled once the admin loads them at runtime (15.3); until then they travel as sources. Signed like the files of
 * decision 0040: Ed25519 over the canonical JSON without its signature.
 */

export interface PluginPackage {
  /** 2: an installed plugin (0044). 1 is the sandboxed plugin file of decision 0040. */
  format: 2
  name: string
  version: string
  /** The SHADE versions it works with. */
  shade: string
  description: string
  /** Path inside the plugin's folder → contents (UTF-8 text). */
  files: Record<string, string>
  signature?: { key: string, value: string }
}

/**
 * What a plugin takes from the instance instead of bundling it: the SDK, and the libraries whose values cross between
 * the plugin and core (schemas, tables, queries), which must be the instance's own (0044, point 5).
 */
export const SHARED_MODULES = ['@shadecms/plugin-sdk/*', 'zod', 'zod/*', 'drizzle-orm', 'drizzle-orm/*']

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
 * Builds the package from a plugin's folder (the one holding `plugin.ts`). Refuses a plugin that doesn't say which
 * SHADE versions it works with, one `validatePlugin` refuses, and, until their tables leave core's migrations (15.5),
 * one with collections.
 */
export async function buildPluginPackage(dir: string): Promise<PluginPackage> {
  const entry = join(dir, 'plugin.ts')
  if (!existsSync(entry)) throw new Error(`No plugin.ts in ${dir}`)
  const plugin = ((await import(pathToFileURL(entry).href)) as { default?: ShadePlugin }).default
  if (!plugin?.name) throw new Error(`${entry} has no plugin as its default export (definePlugin)`)
  if (!plugin.shade) throw new Error(`Plugin "${plugin.name}" must say which SHADE versions it works with (shade: '^${SHADE_VERSION}')`)
  validatePlugin(plugin)
  if (plugin.collections?.length) {
    throw new Error(`Plugin "${plugin.name}" has collections: their tables move into its own migrations with roadmap 15.5; until then it can't be packaged`)
  }

  const bundled = await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
    legalComments: 'none',
    external: [...SHARED_MODULES, 'node:*']
  })
  const files: Record<string, string> = { 'plugin.mjs': bundled.outputFiles[0]!.text }
  for (const folder of [plugin.db?.migrationsFolder, 'admin', 'site']) {
    if (!folder) continue
    for (const path of filesUnder(dir, folder)) files[path] = readFileSync(join(dir, path), 'utf8')
  }
  return { format: 2, name: plugin.name, version: plugin.version, shade: plugin.shade, description: plugin.description, files }
}

/** The file name a package is written under. */
export const packageFileName = (pkg: Pick<PluginPackage, 'name' | 'version'>) => `${pkg.name}-${pkg.version}.shade-plugin.json`

/** Signs a package with a private key (PEM) under the key's name; an earlier signature is replaced. */
export function signPluginPackage(pkg: PluginPackage, privateKeyPem: string, keyName: string): PluginPackage {
  return signPluginFile(pkg as unknown as Record<string, unknown>, privateKeyPem, keyName) as unknown as PluginPackage
}
