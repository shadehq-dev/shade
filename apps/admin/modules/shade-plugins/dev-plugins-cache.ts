import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { PluginAdmin } from '@shadestack/core/schema'

/*
 * The development plugins' plain data, kept between starts of the admin's dev server (modules/shade-plugins.ts).
 * Reading it from the plugins means importing each folder's `plugin.ts`, and through `@shadestack/plugin-sdk/server`
 * the whole of core's server code: seconds. The data only changes with a file that load ran, so the cache keeps the
 * size and time of change of each of them, and is used only while every one is unchanged.
 */

/** What the admin's build reads of a development plugin: plain data only. */
export interface CachedDevPlugin {
  plugin: { name: string, admin?: PluginAdmin, permissions?: { actions: Readonly<Record<string, readonly string[]>>, grants?: Partial<Record<string, readonly string[]>> }, collections?: unknown[] }
  dir: string
}

/** A file as it was when the plugins were loaded: path, size, time of change. */
export type FileStamp = [path: string, size: number, mtimeMs: number]

export interface DevPluginsCache {
  version: number
  /** SHADE_DEV_PLUGINS, with the folder its paths are relative to. */
  setting: string
  files: FileStamp[]
  plugins: CachedDevPlugin[]
}

/** Raised when what the cache keeps, or how it is checked, changes: an older cache is then not used. */
export const DEV_PLUGINS_CACHE_VERSION = 2

/** The part of a plugin the cache keeps, as plain data (what JSON keeps of it, the same whether loaded or cached). */
export function cachedPlugin(plugin: { name: string, admin?: unknown, permissions?: unknown, collections?: unknown }, dir: string): CachedDevPlugin {
  const { name, admin, permissions, collections } = plugin
  return JSON.parse(JSON.stringify({ plugin: { name, admin, permissions, collections }, dir })) as CachedDevPlugin
}

/** A file's stamp, or null when it is gone. */
export function stampOf(path: string): FileStamp | null {
  try {
    const stat = statSync(path)
    return stat.isFile() ? [path, stat.size, stat.mtimeMs] : null
  } catch {
    return null
  }
}

/** pnpm's record of the installed packages (`node_modules/.pnpm/lock.yaml`), in `from` or the nearest folder above. */
export function installRecord(from: string): string | null {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const file = join(dir, 'node_modules', '.pnpm', 'lock.yaml')
    if (existsSync(file)) return file
    if (dir === dirname(dir)) return null
  }
}

/**
 * The files whose change must reload the plugins: every module loaded so far (`loaded`: `require.cache`, where jiti,
 * which loads the admin's modules and through them the plugins, keeps each file it ran: each plugin's own files, core's
 * and the packages' it reached), and the record of the installed packages, for the packages Node loads itself. Null
 * when a plugin's `plugin.ts` is not among them: it was loaded some other way, and nothing would tell when it changes.
 */
export function filesToStamp(loaded: Iterable<string>, pluginFiles: readonly string[], record: string | null): string[] | null {
  const files = new Set([...loaded].map(file => resolve(file)))
  if (!pluginFiles.every(file => files.has(resolve(file)))) return null
  if (record) files.add(resolve(record))
  return [...files].sort()
}

/** The stamps of `files` that exist (a module without a file, such as a built-in, has nothing to compare). */
export function stampsOf(files: readonly string[]): FileStamp[] {
  return files.map(stampOf).filter((stamp): stamp is FileStamp => stamp !== null)
}

/** Whether `cache` holds the plugins of `setting` and every file it was made from is unchanged. */
export function isFresh(cache: DevPluginsCache, setting: string): boolean {
  if (cache.version !== DEV_PLUGINS_CACHE_VERSION || cache.setting !== setting || !Array.isArray(cache.files) || !Array.isArray(cache.plugins)) return false
  return cache.files.every(([path, size, mtimeMs]) => {
    const now = stampOf(path)
    return now !== null && now[1] === size && now[2] === mtimeMs
  })
}

/** The cached plugins of `setting`, or null when there are none or a file they came from changed. */
export function readDevPluginsCache(file: string, setting: string): CachedDevPlugin[] | null {
  let cache: DevPluginsCache
  try {
    cache = JSON.parse(readFileSync(file, 'utf8')) as DevPluginsCache
  } catch {
    return null
  }
  return isFresh(cache, setting) ? cache.plugins : null
}

/** Keeps `cache` in `file`, whole or not at all (another dev server may read it meanwhile). A failure only costs speed. */
export function writeDevPluginsCache(file: string, cache: DevPluginsCache): void {
  const temporary = `${file}.${process.pid}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temporary, JSON.stringify(cache))
    renameSync(temporary, file)
  } catch {
    // The next start loads the plugins again.
  }
}
