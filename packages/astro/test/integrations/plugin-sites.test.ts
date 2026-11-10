import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { fetchPluginSites, pluginSitesModule, writePluginSites } from '../../src/integrations/plugin-sites.ts'

const scratch = mkdtempSync(join(tmpdir(), 'shade-plugin-sites-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('plugin packages’ site parts (roadmap 15.3)', () => {
  it('fetches them with the build token; an API without them has none', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify([{ name: 'probe', version: '1.0.0', files: {} }]), { status: 200 }))
    expect(await fetchPluginSites('https://admin.test/', 'shd_x', fetchFn as typeof fetch)).toEqual([{ name: 'probe', version: '1.0.0', files: {} }])
    expect(fetchFn).toHaveBeenCalledWith('https://admin.test/api/v1/content/plugin-sites', { headers: { authorization: 'Bearer shd_x' } })
    expect(await fetchPluginSites('https://admin.test', undefined, (async () => new Response('', { status: 404 })) as typeof fetch)).toEqual([])
    await expect(fetchPluginSites('https://admin.test', 'bad', (async () => new Response('', { status: 401 })) as typeof fetch)).rejects.toThrow(/answered 401/)
  })

  it('writes each package into its own folder, emptied first, and imports the ones with a site entry', () => {
    const dir = join(scratch, 'plugins')
    mkdirSync(join(dir, 'removed'), { recursive: true })
    writeFileSync(join(dir, 'removed', 'old.ts'), '')
    const entries = writePluginSites([
      { name: 'probe', version: '1.0.0', files: { 'site/index.ts': 'export { default as head } from "./Head.astro"', 'site/Head.astro': '<meta name="probe" />', 'shared/actions.ts': '' } },
      { name: 'no-site', version: '1.0.0', files: { 'shared/x.ts': '' } }
    ], dir)
    expect(entries).toEqual([{ name: 'probe', entry: join(dir, 'probe', 'site', 'index.ts') }])
    expect(readFileSync(join(dir, 'probe', 'site', 'Head.astro'), 'utf8')).toBe('<meta name="probe" />')
    expect(existsSync(join(dir, 'removed'))).toBe(false)

    const code = pluginSitesModule(entries)
    expect(code).toContain(`import * as site0 from ${JSON.stringify(join(dir, 'probe', 'site', 'index.ts').replaceAll(String.fromCharCode(92), '/'))}`)
    expect(code).toContain('{ name: "probe", head: site0.head ?? null }')
    expect(pluginSitesModule([])).toContain('export const pluginSites = [')
  })

  it('never writes outside a package’s folder', () => {
    const dir = join(scratch, 'unsafe')
    for (const path of ['../escape.ts', 'site/../../escape.ts', '/abs.ts', 'site\\x.ts']) {
      expect(() => writePluginSites([{ name: 'probe', version: '1.0.0', files: { [path]: '' } }], dir)).toThrow(/outside its folder/)
    }
    expect(() => writePluginSites([{ name: '../probe', version: '1.0.0', files: {} }], dir)).toThrow(/Not a plugin name/)
    expect(existsSync(join(scratch, 'escape.ts'))).toBe(false)
  })
})
