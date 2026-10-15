import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { devPluginFolders, devPluginsRefusal, loadDevPlugins, withDevPlugins } from './dev'
import type { ShadePlugin } from './define'

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

describe('development mode: plugins from folders (decision 0044)', () => {
  it('reads SHADE_DEV_PLUGINS as folders relative to the repository', () => {
    expect(devPluginFolders('', '/repo')).toEqual([])
    expect(devPluginFolders(' ../shade-plugin-appointments , /abs/commerce ', '/repo').map(path => path.replaceAll(String.fromCharCode(92), '/')))
      .toEqual([expect.stringMatching(/\/shade-plugin-appointments$/), expect.stringMatching(/\/abs\/commerce$/)])
  })

  it('is refused in production', () => {
    expect(devPluginsRefusal('production', ['/x'])).toMatch(/SHADE_DEV_PLUGINS is for development only/)
    expect(devPluginsRefusal('production', [])).toBeNull()
    expect(devPluginsRefusal('development', ['/x'])).toBeNull()
  })

  it('loads a plugin from its folder, with that folder as its own', async () => {
    const [loaded] = await loadDevPlugins([fixture('dev-probe')])
    expect(loaded?.plugin.name).toBe('dev-probe')
    expect(loaded?.dir).toBe(fixture('dev-probe'))
  })

  it('says what is wrong with a folder', async () => {
    await expect(loadDevPlugins([fixture('missing')])).rejects.toThrow(/No plugin\.ts in .*missing/)
    await expect(loadDevPlugins([fixture('dev-collections')])).rejects.toThrow(/"dev-collections" has collections/)
  })

  it('replaces a catalog plugin of the same name, and adds the others', () => {
    const catalog = [{ name: 'appointments', version: '0.1.0' }, { name: 'commerce', version: '0.2.0' }] as ShadePlugin[]
    const folder = { plugin: { name: 'appointments', version: '0.2.0-dev' } as ShadePlugin, dir: '/work/appointments' }
    const extra = { plugin: { name: 'notes', version: '0.0.1' } as ShadePlugin, dir: '/work/notes' }
    const { plugins, dirs } = withDevPlugins(catalog, [folder, extra])
    expect(plugins.map(plugin => `${plugin.name}@${plugin.version}`)).toEqual(['appointments@0.2.0-dev', 'commerce@0.2.0', 'notes@0.0.1'])
    expect(dirs).toEqual({ appointments: '/work/appointments', notes: '/work/notes' })
  })
})
