import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { devModuleFolders, devModulesRefusal, loadDevModules, withDevModules } from '../../../kernel/modules/dev.ts'
import type { ShadeModule } from '../../../kernel/modules/define.ts'

const fixture = (name: string) => fileURLToPath(new URL(`../../testing/fixtures/modules/${name}`, import.meta.url))

describe('development mode: plugins from folders (decision 0011)', () => {
  it('reads SHADE_DEV_MODULES as folders relative to the repository', () => {
    expect(devModuleFolders('', '/repo')).toEqual([])
    expect(devModuleFolders(' ../shade-plugin-bookings , /abs/shop ', '/repo').map(path => path.replaceAll(String.fromCharCode(92), '/')))
      .toEqual([expect.stringMatching(/\/shade-plugin-bookings$/), expect.stringMatching(/\/abs\/shop$/)])
  })

  it('is refused in production', () => {
    expect(devModulesRefusal('production', ['/x'])).toMatch(/SHADE_DEV_MODULES is for development only/)
    expect(devModulesRefusal('production', [])).toBeNull()
    expect(devModulesRefusal('development', ['/x'])).toBeNull()
  })

  // Loading the folder compiles its TypeScript: about 2 seconds alone, past 5 while the whole suite runs at once.
  it('loads a plugin from its folder, with that folder as its own', async () => {
    const [loaded] = await loadDevModules([fixture('dev-probe')])
    expect(loaded?.plugin.name).toBe('dev-probe')
    expect(loaded?.dir).toBe(fixture('dev-probe'))
  }, 30_000)

  it('says what is wrong with a folder', async () => {
    await expect(loadDevModules([fixture('missing')])).rejects.toThrow(/No module\.ts in .*missing/)
  })

  it('replaces a catalog plugin of the same name, and adds the others', () => {
    const catalog = [{ name: 'bookings', version: '0.1.0' }, { name: 'shop', version: '0.2.0' }] as ShadeModule[]
    const folder = { plugin: { name: 'bookings', version: '0.2.0-dev' } as ShadeModule, dir: '/work/bookings' }
    const extra = { plugin: { name: 'notes', version: '0.0.1' } as ShadeModule, dir: '/work/notes' }
    const { plugins, dirs } = withDevModules(catalog, [folder, extra])
    expect(plugins.map(plugin => `${plugin.name}@${plugin.version}`)).toEqual(['bookings@0.2.0-dev', 'shop@0.2.0', 'notes@0.0.1'])
    expect(dirs).toEqual({ bookings: '/work/bookings', notes: '/work/notes' })
  })
})
