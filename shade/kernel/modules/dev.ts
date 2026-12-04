import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ShadeModule } from './define.ts'

/*
 * Development mode (decision 0011, roadmap 15.1): modules loaded from folders that may live outside this repository,
 * in their own (`SHADE_DEV_MODULES=../shade-plugin-appointments,…`), as if they were installed. Unsigned, so never in
 * production. The API and the admin's dev server both read the setting.
 */

export interface DevModule {
  plugin: ShadeModule
  /** The module's folder: its migrations, admin pages and texts are relative to it. */
  dir: string
}

/** `SHADE_DEV_MODULES`: comma-separated folders, relative to the repository root. */
export function devModuleFolders(value: string, repoRoot: string): string[] {
  return value.split(',').map(part => part.trim()).filter(Boolean).map(part => resolve(repoRoot, part))
}

/** Why the setting is refused, or null: folders load unsigned code, so production never takes them. */
export function devModulesRefusal(nodeEnv: string | undefined, folders: readonly string[]): string | null {
  return nodeEnv === 'production' && folders.length
    ? 'SHADE_DEV_MODULES is for development only: production installs signed plugins (decision 0011)'
    : null
}

/** Imports each folder's `module.ts` (its default export). Says which folder is wrong and why. */
export async function loadDevModules(folders: readonly string[]): Promise<DevModule[]> {
  const loaded: DevModule[] = []
  for (const dir of folders) {
    const file = join(dir, 'module.ts')
    if (!existsSync(file)) throw new Error(`No module.ts in ${dir} (SHADE_DEV_MODULES)`)
    const plugin = ((await import(pathToFileURL(file).href)) as { default?: ShadeModule }).default
    if (!plugin?.name) throw new Error(`${file} has no plugin as its default export (defineModule)`)
    loaded.push({ plugin, dir })
  }
  return loaded
}

/**
 * The modules to load: the installed ones, with a folder's module replacing an installed one of the same name
 * (working on a module in its repository while the instance has its package), and the folders' others added. `dirs`:
 * the folders of the folder modules, for `loadModules`' `moduleDirs`.
 */
export function withDevModules(installed: readonly ShadeModule[], dev: readonly DevModule[]): { plugins: ShadeModule[], dirs: Record<string, string> } {
  const fromFolders = new Map(dev.map(entry => [entry.plugin.name, entry.plugin]))
  const plugins = [
    ...installed.map(plugin => fromFolders.get(plugin.name) ?? plugin),
    ...dev.map(entry => entry.plugin).filter(plugin => !installed.some(own => own.name === plugin.name))
  ]
  return { plugins, dirs: Object.fromEntries(dev.map(entry => [entry.plugin.name, entry.dir])) }
}
