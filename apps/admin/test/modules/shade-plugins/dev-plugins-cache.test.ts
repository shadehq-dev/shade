import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cachedPlugin, DEV_PLUGINS_CACHE_VERSION, filesToStamp, installRecord, readDevPluginsCache, stampsOf, writeDevPluginsCache, type DevPluginsCache } from '../../../modules/shade-plugins/dev-plugins-cache.ts'

/*
 * The admin's dev server keeps the development plugins' data between starts (modules/shade-plugins.ts): it must give
 * them up as soon as a file their load ran changes, is gone, or the setting names other folders.
 */
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shade-dev-plugins-cache-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const plugin = { name: 'probe', admin: { pages: [{ path: '/plugins/probe', file: 'admin/index.vue' }] } }

/** A plugin folder whose plugin.ts imports another file, cached as the module does. */
function cacheProbe(setting = 'plugins/probe'): { cacheFile: string, pluginFile: string, imported: string } {
  const folder = join(dir, 'probe')
  mkdirSync(folder, { recursive: true })
  const pluginFile = join(folder, 'plugin.ts')
  const imported = join(folder, 'shared.ts')
  writeFileSync(pluginFile, 'import { x } from \'./shared\'\n')
  writeFileSync(imported, 'export const x = 1\n')
  const files = filesToStamp([pluginFile, imported, 'node:fs'], [pluginFile], null)!
  const cacheFile = join(dir, 'cache', 'dev-plugins.json')
  writeDevPluginsCache(cacheFile, { version: DEV_PLUGINS_CACHE_VERSION, setting, files: stampsOf(files), plugins: [cachedPlugin(plugin, folder)] })
  return { cacheFile, pluginFile, imported }
}

describe('the development plugins cache', () => {
  it('gives the plugins back while nothing changed', () => {
    const { cacheFile } = cacheProbe()
    expect(readDevPluginsCache(cacheFile, 'plugins/probe')).toEqual([{ plugin, dir: join(dir, 'probe') }])
  })

  it('is given up when a file plugin.ts imports changes, even keeping its size', () => {
    const { cacheFile, imported } = cacheProbe()
    writeFileSync(imported, 'export const x = 2\n')
    utimesSync(imported, new Date(), new Date(Date.now() + 5000))
    expect(readDevPluginsCache(cacheFile, 'plugins/probe')).toBeNull()
  })

  it('is given up when a file changes size within the same time stamp', () => {
    const { cacheFile, pluginFile } = cacheProbe()
    const { mtime } = statSync(pluginFile)
    writeFileSync(pluginFile, 'import { x } from \'./shared\'\nexport default x\n')
    utimesSync(pluginFile, mtime, mtime)
    expect(readDevPluginsCache(cacheFile, 'plugins/probe')).toBeNull()
  })

  it('is given up when a file it was made from is gone', () => {
    const { cacheFile, imported } = cacheProbe()
    rmSync(imported)
    expect(readDevPluginsCache(cacheFile, 'plugins/probe')).toBeNull()
  })

  it('is given up when SHADE_DEV_PLUGINS names other folders', () => {
    const { cacheFile } = cacheProbe()
    expect(readDevPluginsCache(cacheFile, 'plugins/probe,plugins/other')).toBeNull()
  })

  it('is given up when it was written by another version, or is not JSON, or missing', () => {
    const { cacheFile } = cacheProbe()
    const other: DevPluginsCache = { version: DEV_PLUGINS_CACHE_VERSION + 1, setting: 'plugins/probe', files: [], plugins: [] }
    writeDevPluginsCache(cacheFile, other)
    expect(readDevPluginsCache(cacheFile, 'plugins/probe')).toBeNull()
    writeFileSync(cacheFile, '{')
    expect(readDevPluginsCache(cacheFile, 'plugins/probe')).toBeNull()
    expect(readDevPluginsCache(join(dir, 'none.json'), 'plugins/probe')).toBeNull()
  })

  it('is not made when a plugin.ts is not among the loaded files: nothing would tell when it changes', () => {
    expect(filesToStamp([join(dir, 'core.ts')], [join(dir, 'probe', 'plugin.ts')], null)).toBeNull()
  })

  it('stamps the record of the installed packages too, found in a folder above', () => {
    mkdirSync(join(dir, 'node_modules', '.pnpm'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', '.pnpm', 'lock.yaml'), 'lockfileVersion: 9.0\n')
    mkdirSync(join(dir, 'apps', 'admin'), { recursive: true })
    const record = installRecord(join(dir, 'apps', 'admin'))
    expect(record).toBe(join(dir, 'node_modules', '.pnpm', 'lock.yaml'))
    const pluginFile = join(dir, 'plugin.ts')
    expect(filesToStamp([pluginFile], [pluginFile], record)).toEqual([pluginFile, record].sort())
  })

  it('keeps only the plain data of a plugin, the same as JSON gives', () => {
    const loaded = { ...plugin, collections: [{ slug: 'x', hooks: { beforeChange: () => {} } }], server: { routes: [] }, permissions: { actions: { 'probe.read': [] } } }
    expect(cachedPlugin(loaded, dir)).toEqual({ plugin: { name: 'probe', admin: plugin.admin, collections: [{ slug: 'x', hooks: {} }], permissions: { actions: { 'probe.read': [] } } }, dir })
  })
})
