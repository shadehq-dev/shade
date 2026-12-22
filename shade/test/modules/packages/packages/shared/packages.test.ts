import { describe, expect, it } from 'vitest'
import { ModulePackageFile, type ModulePackageFileRef } from '../../../../../modules/packages/packages/shared/packages.ts'

/**
 * A format 3 package: files as hash refs, built from the given path → content map. The schema checks only the hash's
 * format (64 lowercase hex), not its value — real SHA-256 is computed and verified server-side (the file-store tests) —
 * and a shared/ file may not import node:crypto or server code (decision 0003), so each file gets a deterministic
 * stand-in hash here.
 */
const pkg = (files: Record<string, string>) => {
  let n = 0
  return {
    format: 3 as const,
    name: 'notes',
    version: '1.0.0',
    shade: '^0.1.0',
    description: 'Notes',
    capabilities: {},
    uses: [],
    dashPlaces: {},
    files: Object.entries(files).map(([path, content]): ModulePackageFileRef => {
      const bytes = Buffer.from(content, 'utf8')
      return { path, hash: (++n).toString(16).padStart(64, '0'), size: bytes.length }
    })
  }
}

describe('a module package (decision 0011)', () => {
  it('accepts files inside the module folder', () => {
    expect(ModulePackageFile.safeParse(pkg({ 'module.mjs': 'export default {}', 'migrations/meta/_journal.json': '{}', 'dash/locales/nl.json': '{}' })).success).toBe(true)
  })

  it('accepts a zero-byte file: esbuild emits an empty shared chunk when pages side-effect-import a module that compiles to nothing', () => {
    const parsed = ModulePackageFile.safeParse(pkg({ 'module.mjs': 'export default {}', 'dash-dist/chunks/chunk-EC2CDZ7M.mjs': '' }))
    expect(parsed.success).toBe(true)
    expect(parsed.data?.files.find(file => file.path === 'dash-dist/chunks/chunk-EC2CDZ7M.mjs')?.size).toBe(0)
  })

  it('refuses a path that would leave the module folder when unpacked, and a package without module.mjs', () => {
    for (const path of ['../evil.mjs', '/etc/passwd', 'dash/../../x', 'a/./b', `C:${String.fromCharCode(92)}x`, 'dash//x', '.hidden']) {
      expect(ModulePackageFile.safeParse(pkg({ 'module.mjs': '', [path]: '' })).success, path).toBe(false)
    }
    expect(ModulePackageFile.safeParse(pkg({ 'other.mjs': '' })).success).toBe(false)
  })

  it('needs what `shade-module build` always writes: its capabilities, uses and admin places', () => {
    const { capabilities: _capabilities, uses: _uses, dashPlaces: _dashPlaces, ...bare } = pkg({ 'module.mjs': '' })
    for (const missing of [{ ...bare, uses: [], dashPlaces: {} }, { ...bare, capabilities: {}, dashPlaces: {} }, { ...bare, capabilities: {}, uses: [] }]) {
      expect(ModulePackageFile.safeParse(missing).success).toBe(false)
    }
  })
})

describe('a package that declares a capability under a name it had before (decision 0002 point 9.1)', () => {
  const entry = { need: 'optional', params: {}, lines: ['GET /notes/:id', 'socket /rooms/:room (public)'] }

  it('takes realtime, and refuses live as an unknown capability', () => {
    const parsed = ModulePackageFile.parse({ ...pkg({ 'module.mjs': 'export default {}' }), capabilities: { realtime: entry, kv: { need: 'required', params: {}, lines: [] } } })
    expect(parsed.capabilities).toEqual({ realtime: entry, kv: { need: 'required', params: {}, lines: [] } })
    expect(ModulePackageFile.safeParse({ ...pkg({ 'module.mjs': 'export default {}' }), capabilities: { live: entry } }).success).toBe(false)
  })
})
