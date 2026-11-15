import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginPackageFile } from '@shadestack/core/schema'
import { afterAll, describe, expect, it } from 'vitest'
import { importPluginPackages, pluginDeprecationWarnings, pluginExperimentalNotices, unpackPluginPackages } from '../../src/plugins/plugin-packages.ts'

// A plugin.mjs that imports nothing, so it loads without the module hooks: one user route and one public route.
const code = [
  'const handler = async () => null',
  'export default { name: \'wish-list\', version: \'1.0.0\', description: \'Test only\', server: { routes: [',
  '  { method: \'GET\', path: \'/mine\', auth: \'user\', handler },',
  '  { method: \'GET\', path: \'/count\', auth: \'public\', rateLimit: { limit: 60, windowMs: 60000, key: \'ip\' }, handler }',
  '] } }'
].join('\n')
const line = (lines: string[]) => ({ need: 'required' as const, params: {}, lines })
/** What the plugin.mjs needs: its two routes, the user route also as `users`. */
const declared: PluginPackageFile['capabilities'] = { http: line(['GET /count (public)', 'GET /mine (user)']), users: line(['route GET /mine']) }
const pkg = (version: string, capabilities: PluginPackageFile['capabilities'] = declared): PluginPackageFile => ({
  format: 2,
  name: 'wish-list',
  version,
  shade: '*',
  description: 'Test only',
  capabilities,
  uses: [],
  adminPlaces: {},
  files: { 'plugin.mjs': code.replace('\'1.0.0\'', `'${version}'`) }
})

const root = mkdtempSync(join(tmpdir(), 'shade-plugin-packages-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('loading installed packages (decisions 0007, 0011)', () => {
  it('refuses a package whose manifest needs more than its signed capabilities declare', async () => {
    const listed = await importPluginPackages(unpackPluginPackages([pkg('1.0.0')], join(root, 'listed')))
    expect(listed.refused).toEqual([])
    expect(listed.loaded.map(({ plugin }) => plugin.name)).toEqual(['wish-list'])

    // The admin consented to a public route only: the user route was never shown, so the package does not load.
    const hiding = await importPluginPackages(unpackPluginPackages([pkg('1.0.1', { http: line(['GET /count (public)']) })], join(root, 'hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '1.0.1', reason: 'capabilities', detail: expect.stringContaining('GET /mine (user)') }])

    // A package that declares nothing may do none of it.
    const none = await importPluginPackages(unpackPluginPackages([pkg('1.0.2', {})], join(root, 'none')))
    expect(none.refused).toEqual([{ name: 'wish-list', version: '1.0.2', reason: 'capabilities', detail: expect.stringContaining('GET /count (public)') }])
  })

  it('refuses a package whose manifest shows in more places of the admin than its signed list says (decision 0009)', async () => {
    const admin = 'admin: { widgets: [{ id: "to-ship", label: "To ship", file: "admin/ToShip.vue", requires: "content.read" }], panels: [{ id: "facts", label: "Facts", file: "admin/Facts.vue", requires: "content.read", collections: ["posts"] }] }, '
    const withAdmin = (version: string, adminPlaces: PluginPackageFile['adminPlaces'] = {}): PluginPackageFile => {
      // Its declaration names the places too (for information); here only the signed list of places differs.
      const base = pkg(version, { ...declared, adminPlaces: line(['panels posts', 'widgets to-ship']) })
      return { ...base, adminPlaces, files: { 'plugin.mjs': base.files['plugin.mjs']!.replace('server: {', `${admin}server: {`) } }
    }
    const listed = await importPluginPackages(unpackPluginPackages([withAdmin('2.0.0', { widgets: ['to-ship'], panels: ['posts'] })], join(root, 'places-listed')))
    expect(listed.refused).toEqual([])
    // The consent screen showed the widget only: the panel beside the posts was never shown, so the package does not load.
    const hiding = await importPluginPackages(unpackPluginPackages([withAdmin('2.0.1', { widgets: ['to-ship'] })], join(root, 'places-hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '2.0.1', reason: 'capabilities', detail: expect.stringContaining('panels: posts') }])
    // A package whose list is empty shows in none.
    const none = await importPluginPackages(unpackPluginPackages([withAdmin('2.0.2')], join(root, 'places-none')))
    expect(none.refused).toEqual([{ name: 'wish-list', version: '2.0.2', reason: 'capabilities', detail: expect.stringContaining('widgets: to-ship; panels: posts') }])
  })
})

describe('loading installed packages that build on other plugins (decision 0009)', () => {
  it('refuses a package whose manifest requires other plugins than its signed list says', async () => {
    const requiring = (version: string, signed?: Record<string, string>): PluginPackageFile => {
      const base = pkg(version)
      return { ...base, ...(signed ? { requires: signed } : {}), files: { 'plugin.mjs': base.files['plugin.mjs']!.replace('server: {', 'requires: { shelf: \'^1.0.0\' }, server: {') } }
    }
    const listed = await importPluginPackages(unpackPluginPackages([requiring('3.0.0', { shelf: '^1.0.0' })], join(root, 'requires-listed')))
    expect(listed.refused).toEqual([])
    // Built by an older shade-plugin, or edited before signing: the consent never named shelf, nor whose collections it uses.
    const hiding = await importPluginPackages(unpackPluginPackages([requiring('3.0.1')], join(root, 'requires-hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '3.0.1', reason: 'requires', detail: expect.stringContaining('its plugin.mjs requires shelf ^1.0.0, its signed package none') }])
    // Another range than the one signed counts too.
    const other = await importPluginPackages(unpackPluginPackages([requiring('3.0.2', { shelf: '^2.0.0' })], join(root, 'requires-other')))
    expect(other.refused).toEqual([{ name: 'wish-list', version: '3.0.2', reason: 'requires', detail: expect.stringContaining('its signed package shelf ^2.0.0') }])
  })

  it('refuses a package whose manifest must find other data migrations done than its signed list says (decision 0049 point 9.2)', async () => {
    const contracting = (version: string, signed?: Record<string, number>): PluginPackageFile => {
      const base = pkg(version)
      return { ...base, ...(signed ? { contractAfter: signed } : {}), files: { 'plugin.mjs': base.files['plugin.mjs']!.replace('server: {', 'contractAfter: { prices: 2 }, server: {') } }
    }
    const listed = await importPluginPackages(unpackPluginPackages([contracting('5.0.0', { prices: 2 })], join(root, 'contract-listed')))
    expect(listed.refused).toEqual([])
    // Installing checked the signed marks: a manifest with others would skip that check.
    const hiding = await importPluginPackages(unpackPluginPackages([contracting('5.0.1')], join(root, 'contract-hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '5.0.1', reason: 'contract', detail: expect.stringContaining('its plugin.mjs must find prices 2 done, its signed package none') }])
    const other = await importPluginPackages(unpackPluginPackages([contracting('5.0.2', { prices: 1 })], join(root, 'contract-other')))
    expect(other.refused).toEqual([{ name: 'wish-list', version: '5.0.2', reason: 'contract', detail: expect.stringContaining('its signed package prices 1') }])
  })

  it('leaves out a package whose plugin.mjs throws when imported, or is another plugin, and still loads the rest', async () => {
    const named = (name: string, version: string) => code.replace(`'wish-list'`, `'${name}'`).replace(`'1.0.0'`, `'${version}'`)
    const throwing = { ...pkg('4.0.0'), files: { 'plugin.mjs': `throw new Error('broken at the top')` } }
    const other = { ...pkg('4.0.1'), files: { 'plugin.mjs': named('someone-else', '4.0.1') } }
    const fine = { ...pkg('4.0.2'), name: 'wish-list-2', files: { 'plugin.mjs': named('wish-list-2', '4.0.2') } }
    const result = await importPluginPackages(unpackPluginPackages([throwing, other, fine], join(root, 'load')))
    expect(result.loaded.map(({ plugin }) => plugin.name)).toEqual(['wish-list-2'])
    expect(result.refused).toEqual([
      { name: 'wish-list', version: '4.0.0', reason: 'load', detail: 'its plugin.mjs failed to load (Error: broken at the top)' },
      { name: 'wish-list', version: '4.0.1', reason: 'load', detail: 'its plugin.mjs is not the wish-list plugin 4.0.1' }
    ])
  })
})

describe('deprecated names the loaded plugins use (decision 0009)', () => {
  it('warns about each, naming the plugin: its manifest’s parts, and the SDK’s names its plugin.mjs imports', () => {
    const contract = {
      entries: {
        '@shadestack/plugin-sdk/server': { listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '0.1.0', use: 'findEntries' } }, findEntries: { since: '0.1.0', kind: 'value' } },
        'manifest': { services: { since: '0.1.0', kind: 'part', deprecated: { in: '0.1.0' } } }
      },
      releases: {}
    }
    const bundled = { ...pkg('1.0.0'), files: { 'plugin.mjs': `import { listEntries, findEntries } from "@shadestack/plugin-sdk/server";\n${code}` } }
    const plugin = { name: 'wish-list', version: '1.0.0', description: 'Test only', services: ['email'] }
    expect(pluginDeprecationWarnings([{ plugin, pkg: bundled }, { plugin: { name: 'from-folder', version: '1.0.0', description: 'x' } }], contract)).toEqual([
      'The wish-list plugin uses the manifest part "services", deprecated since SHADE 0.1.0. It keeps working until at least SHADE 0.2.0.',
      'The wish-list plugin uses listEntries from @shadestack/plugin-sdk/server, deprecated since SHADE 0.1.0; use findEntries instead. It keeps working until at least SHADE 0.2.0.'
    ])
    // SHADE's own contract deprecates nothing yet.
    expect(pluginDeprecationWarnings([{ plugin, pkg: bundled }])).toEqual([])
  })
})

describe('experimental manifest parts the loaded plugins use (decision 0009 point 6)', () => {
  it('gives a notice for each plugin that sets any, naming it and them, from SHADE\'s own contract', () => {
    const shop = { name: 'shop', version: '1.0.0', description: 'Test only', payments: { onStatus: async () => {} }, forms: undefined }
    const plain = { name: 'plain', version: '1.0.0', description: 'Test only' }
    expect(pluginExperimentalNotices([{ plugin: shop }, { plugin: plain }])).toEqual([
      'The shop plugin uses the experimental manifest part "payments". It may change in a minor version of SHADE.'
    ])
  })
})
