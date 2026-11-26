import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { devPluginFolders, devPluginsRefusal, loadDevPlugins, withDevPlugins } from '../../../kernel/plugins/dev.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'

const fixture = (name: string) => fileURLToPath(new URL(`../../testing/fixtures/plugins/${name}`, import.meta.url))

describe('development mode: plugins from folders (decision 0011)', () => {
  it('reads SHADE_DEV_PLUGINS as folders relative to the repository', () => {
    expect(devPluginFolders('', '/repo')).toEqual([])
    expect(devPluginFolders(' ../shade-plugin-bookings , /abs/shop ', '/repo').map(path => path.replaceAll(String.fromCharCode(92), '/')))
      .toEqual([expect.stringMatching(/\/shade-plugin-bookings$/), expect.stringMatching(/\/abs\/shop$/)])
  })

  it('is refused in production', () => {
    expect(devPluginsRefusal('production', ['/x'])).toMatch(/SHADE_DEV_PLUGINS is for development only/)
    expect(devPluginsRefusal('production', [])).toBeNull()
    expect(devPluginsRefusal('development', ['/x'])).toBeNull()
  })

  // Loading the folder compiles its TypeScript: about 2 seconds alone, past 5 while the whole suite runs at once.
  it('loads a plugin from its folder, with that folder as its own', async () => {
    const [loaded] = await loadDevPlugins([fixture('dev-probe')])
    expect(loaded?.plugin.name).toBe('dev-probe')
    expect(loaded?.dir).toBe(fixture('dev-probe'))
  }, 30_000)

  it('says what is wrong with a folder', async () => {
    await expect(loadDevPlugins([fixture('missing')])).rejects.toThrow(/No plugin\.ts in .*missing/)
  })

  it('replaces a catalog plugin of the same name, and adds the others', () => {
    const catalog = [{ name: 'bookings', version: '0.1.0' }, { name: 'shop', version: '0.2.0' }] as ShadePlugin[]
    const folder = { plugin: { name: 'bookings', version: '0.2.0-dev' } as ShadePlugin, dir: '/work/bookings' }
    const extra = { plugin: { name: 'notes', version: '0.0.1' } as ShadePlugin, dir: '/work/notes' }
    const { plugins, dirs } = withDevPlugins(catalog, [folder, extra])
    expect(plugins.map(plugin => `${plugin.name}@${plugin.version}`)).toEqual(['bookings@0.2.0-dev', 'shop@0.2.0', 'notes@0.0.1'])
    expect(dirs).toEqual({ bookings: '/work/bookings', notes: '/work/notes' })
  })
})
