import { describe, expect, it } from 'vitest'
import { PluginPackageFile } from '../../../../features/plugin-manager/shared/packages.ts'

const pkg = (files: Record<string, string>) => ({ format: 2, name: 'notes', version: '1.0.0', shade: '^0.1.0', description: 'Notes', capabilities: {}, uses: [], adminPlaces: {}, files })

describe('a plugin package (decision 0011)', () => {
  it('accepts files inside the plugin folder', () => {
    expect(PluginPackageFile.safeParse(pkg({ 'plugin.mjs': 'export default {}', 'migrations/meta/_journal.json': '{}', 'admin/locales/nl.json': '{}' })).success).toBe(true)
  })

  it('refuses a path that would leave the plugin folder when unpacked, and a package without plugin.mjs', () => {
    for (const path of ['../evil.mjs', '/etc/passwd', 'admin/../../x', 'a/./b', `C:${String.fromCharCode(92)}x`, 'admin//x', '.hidden']) {
      expect(PluginPackageFile.safeParse(pkg({ 'plugin.mjs': '', [path]: '' })).success, path).toBe(false)
    }
    expect(PluginPackageFile.safeParse(pkg({ 'other.mjs': '' })).success).toBe(false)
  })

  it('needs what `shade-plugin build` always writes: its capabilities, uses and admin places', () => {
    const { capabilities: _capabilities, uses: _uses, adminPlaces: _adminPlaces, ...bare } = pkg({ 'plugin.mjs': '' })
    for (const missing of [{ ...bare, uses: [], adminPlaces: {} }, { ...bare, capabilities: {}, adminPlaces: {} }, { ...bare, capabilities: {}, uses: [] }]) {
      expect(PluginPackageFile.safeParse(missing).success).toBe(false)
    }
  })
})

describe('a package that declares a capability under a name it had before (decision 0002 point 9.1)', () => {
  const entry = { need: 'optional', params: {}, lines: ['GET /notes/:id', 'socket /rooms/:room (public)'] }

  it('takes realtime, and refuses live as an unknown capability', () => {
    const parsed = PluginPackageFile.parse({ ...pkg({ 'plugin.mjs': 'export default {}' }), capabilities: { realtime: entry, kv: { need: 'required', params: {}, lines: [] } } })
    expect(parsed.capabilities).toEqual({ realtime: entry, kv: { need: 'required', params: {}, lines: [] } })
    expect(PluginPackageFile.safeParse({ ...pkg({ 'plugin.mjs': 'export default {}' }), capabilities: { live: entry } }).success).toBe(false)
  })
})
