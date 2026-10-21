import { describe, expect, it } from 'vitest'
import { PluginPackageFile } from './packages'

const pkg = (files: Record<string, string>) => ({ format: 2, name: 'notes', version: '1.0.0', shade: '^0.1.0', description: 'Notes', files })

describe('a plugin package (decision 0007)', () => {
  it('accepts files inside the plugin folder', () => {
    expect(PluginPackageFile.safeParse(pkg({ 'plugin.mjs': 'export default {}', 'migrations/meta/_journal.json': '{}', 'admin/locales/nl.json': '{}' })).success).toBe(true)
  })

  it('refuses a path that would leave the plugin folder when unpacked, and a package without plugin.mjs', () => {
    for (const path of ['../evil.mjs', '/etc/passwd', 'admin/../../x', 'a/./b', `C:${String.fromCharCode(92)}x`, 'admin//x', '.hidden']) {
      expect(PluginPackageFile.safeParse(pkg({ 'plugin.mjs': '', [path]: '' })).success, path).toBe(false)
    }
    expect(PluginPackageFile.safeParse(pkg({ 'other.mjs': '' })).success).toBe(false)
  })
})
