import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ShadePlugin } from './define'

/*
 * Development mode (decision 0044, roadmap 15.1): plugins loaded from folders that may live outside this repository,
 * in their own (`SHADE_DEV_PLUGINS=../shade-plugin-appointments,…`), as if they were installed. Unsigned, so never in
 * production. The API and the admin's dev server both read the setting. Until packaging gives a plugin's collections
 * their own migrations, a plugin with collections can't be loaded this way.
 */

export interface DevPlugin {
  plugin: ShadePlugin
  /** The plugin's folder: its migrations, admin pages and texts are relative to it. */
  dir: string
}

/** `SHADE_DEV_PLUGINS`: comma-separated folders, relative to the repository root. */
export function devPluginFolders(value: string, repoRoot: string): string[] {
  return value.split(',').map(part => part.trim()).filter(Boolean).map(part => resolve(repoRoot, part))
}

/** Why the setting is refused, or null: folders load unsigned code, so production never takes them. */
export function devPluginsRefusal(nodeEnv: string | undefined, folders: readonly string[]): string | null {
  return nodeEnv === 'production' && folders.length
    ? 'SHADE_DEV_PLUGINS is for development only: production installs signed plugins (decision 0044)'
    : null
}

/** Imports each folder's `plugin.ts` (its default export). Says which folder is wrong and why. */
export async function loadDevPlugins(folders: readonly string[]): Promise<DevPlugin[]> {
  const loaded: DevPlugin[] = []
  for (const dir of folders) {
    const file = join(dir, 'plugin.ts')
    if (!existsSync(file)) throw new Error(`No plugin.ts in ${dir} (SHADE_DEV_PLUGINS)`)
    const plugin = ((await import(pathToFileURL(file).href)) as { default?: ShadePlugin }).default
    if (!plugin?.name) throw new Error(`${file} has no plugin as its default export (definePlugin)`)
    if (plugin.collections?.length) {
      throw new Error(`Plugin "${plugin.name}" has collections: their tables come with packaging (roadmap 15.1), not yet in development mode`)
    }
    loaded.push({ plugin, dir })
  }
  return loaded
}

/**
 * The plugins to load: the catalog, with a folder's plugin replacing the catalog's of the same name (working on a
 * plugin in its own repository while the catalog still has it), and the folders' others added. `dirs`: the folders
 * of the folder plugins, for `loadPlugins`' `pluginDirs`.
 */
export function withDevPlugins(catalog: readonly ShadePlugin[], dev: readonly DevPlugin[]): { plugins: ShadePlugin[], dirs: Record<string, string> } {
  const fromFolders = new Map(dev.map(entry => [entry.plugin.name, entry.plugin]))
  const plugins = [
    ...catalog.map(plugin => fromFolders.get(plugin.name) ?? plugin),
    ...dev.map(entry => entry.plugin).filter(plugin => !catalog.some(own => own.name === plugin.name))
  ]
  return { plugins, dirs: Object.fromEntries(dev.map(entry => [entry.plugin.name, entry.dir])) }
}
