import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cachedModule, DEV_PLUGINS_CACHE_VERSION, filesToStamp, installRecord, readDevModulesCache, stampsOf, writeDevModulesCache, type DevModulesCache } from '../../../modules/shade-installed-modules/dev-modules-cache.ts'

/*
 * The admin's dev server keeps the development modules' data between starts (modules/shade-installed-modules.ts): it must give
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

/** A module folder whose module.ts imports another file, cached as the module does. */
function cacheProbe(setting = 'plugins/probe'): { cacheFile: string, moduleFile: string, imported: string } {
  const folder = join(dir, 'probe')
  mkdirSync(folder, { recursive: true })
  const moduleFile = join(folder, 'module.ts')
  const imported = join(folder, 'shared.ts')
  writeFileSync(moduleFile, 'import { x } from \'./shared\'\n')
  writeFileSync(imported, 'export const x = 1\n')
  const files = filesToStamp([moduleFile, imported, 'node:fs'], [moduleFile], null)!
  const cacheFile = join(dir, 'cache', 'dev-plugins.json')
  writeDevModulesCache(cacheFile, { version: DEV_PLUGINS_CACHE_VERSION, setting, files: stampsOf(files), plugins: [cachedModule(plugin, folder)] })
  return { cacheFile, moduleFile, imported }
}

describe('the development plugins cache', () => {
  it('gives the plugins back while nothing changed', () => {
    const { cacheFile } = cacheProbe()
    expect(readDevModulesCache(cacheFile, 'plugins/probe')).toEqual([{ plugin, dir: join(dir, 'probe') }])
  })

  it('is given up when a file module.ts imports changes, even keeping its size', () => {
    const { cacheFile, imported } = cacheProbe()
    writeFileSync(imported, 'export const x = 2\n')
    utimesSync(imported, new Date(), new Date(Date.now() + 5000))
    expect(readDevModulesCache(cacheFile, 'plugins/probe')).toBeNull()
  })

  it('is given up when a file changes size within the same time stamp', () => {
    const { cacheFile, moduleFile } = cacheProbe()
    const { mtime } = statSync(moduleFile)
    writeFileSync(moduleFile, 'import { x } from \'./shared\'\nexport default x\n')
    utimesSync(moduleFile, mtime, mtime)
    expect(readDevModulesCache(cacheFile, 'plugins/probe')).toBeNull()
  })

  it('is given up when a file it was made from is gone', () => {
    const { cacheFile, imported } = cacheProbe()
    rmSync(imported)
    expect(readDevModulesCache(cacheFile, 'plugins/probe')).toBeNull()
  })

  it('is given up when SHADE_DEV_PLUGINS names other folders', () => {
    const { cacheFile } = cacheProbe()
    expect(readDevModulesCache(cacheFile, 'plugins/probe,plugins/other')).toBeNull()
  })

  it('is given up when it was written by another version, or is not JSON, or missing', () => {
    const { cacheFile } = cacheProbe()
    const other: DevModulesCache = { version: DEV_PLUGINS_CACHE_VERSION + 1, setting: 'plugins/probe', files: [], plugins: [] }
    writeDevModulesCache(cacheFile, other)
    expect(readDevModulesCache(cacheFile, 'plugins/probe')).toBeNull()
    writeFileSync(cacheFile, '{')
    expect(readDevModulesCache(cacheFile, 'plugins/probe')).toBeNull()
    expect(readDevModulesCache(join(dir, 'none.json'), 'plugins/probe')).toBeNull()
  })

  it('is not made when a module.ts is not among the loaded files: nothing would tell when it changes', () => {
    expect(filesToStamp([join(dir, 'core.ts')], [join(dir, 'probe', 'module.ts')], null)).toBeNull()
  })

  it('stamps the record of the installed packages too, found in a folder above', () => {
    mkdirSync(join(dir, 'node_modules', '.pnpm'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', '.pnpm', 'lock.yaml'), 'lockfileVersion: 9.0\n')
    mkdirSync(join(dir, 'apps', 'admin'), { recursive: true })
    const record = installRecord(join(dir, 'apps', 'admin'))
    expect(record).toBe(join(dir, 'node_modules', '.pnpm', 'lock.yaml'))
    const moduleFile = join(dir, 'module.ts')
    expect(filesToStamp([moduleFile], [moduleFile], record)).toEqual([moduleFile, record].sort())
  })

  it('keeps only the plain data of a plugin, the same as JSON gives', () => {
    const loaded = { ...plugin, collections: [{ slug: 'x', hooks: { beforeChange: () => {} } }], server: { routes: [] }, permissions: { actions: { 'probe.read': [] } } }
    expect(cachedModule(loaded, dir)).toEqual({ plugin: { name: 'probe', admin: plugin.admin, collections: [{ slug: 'x', hooks: {} }], permissions: { actions: { 'probe.read': [] } } }, dir })
  })
})
