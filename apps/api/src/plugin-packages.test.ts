import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginPackageFile } from '@shadestack/core/schema'
import { afterAll, describe, expect, it } from 'vitest'
import { importPluginPackages, pluginDeprecationWarnings, unpackPluginPackages } from './plugin-packages'

// A plugin.mjs that imports nothing, so it loads without the module hooks: one visitor route and one public route.
const code = [
  'const handler = async () => null',
  'export default { name: \'wish-list\', version: \'1.0.0\', description: \'Test only\', server: { routes: [',
  '  { method: \'GET\', path: \'/mine\', auth: \'visitor\', handler },',
  '  { method: \'GET\', path: \'/count\', auth: \'public\', rateLimit: { limit: 60, windowMs: 60000, key: \'ip\' }, handler }',
  '] } }'
].join('\n')
const pkg = (version: string, abilities?: PluginPackageFile['abilities']): PluginPackageFile => ({
  format: 2,
  name: 'wish-list',
  version,
  shade: '*',
  description: 'Test only',
  ...(abilities ? { abilities } : {}),
  files: { 'plugin.mjs': code.replace('\'1.0.0\'', `'${version}'`) }
})

const root = mkdtempSync(join(tmpdir(), 'shade-plugin-packages-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('loading installed packages (decisions 0044, 0053)', () => {
  it('refuses a package whose manifest can do more than its signed list of abilities says', async () => {
    const listed = await importPluginPackages(unpackPluginPackages([pkg('1.0.0', { visitorRoutes: ['GET /mine'], publicRoutes: ['GET /count'] })], join(root, 'listed')))
    expect(listed.refused).toEqual([])
    expect(listed.loaded.map(({ plugin }) => plugin.name)).toEqual(['wish-list'])

    // The admin consented to a public route only: the visitor route was never shown, so the package does not load.
    const hiding = await importPluginPackages(unpackPluginPackages([pkg('1.0.1', { publicRoutes: ['GET /count'] })], join(root, 'hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '1.0.1', reason: 'abilities', detail: expect.stringContaining('visitorRoutes GET /mine') }])

    // A package built before the list existed may do none of it.
    const old = await importPluginPackages(unpackPluginPackages([pkg('1.0.2')], join(root, 'old')))
    expect(old.refused).toEqual([{ name: 'wish-list', version: '1.0.2', reason: 'abilities', detail: expect.stringContaining('visitorRoutes GET /mine; publicRoutes GET /count') }])
  })

  it('refuses a package whose manifest shows in more places of the admin than its signed list says (decision 0056)', async () => {
    const admin = 'admin: { widgets: [{ id: "to-ship", label: "To ship", file: "admin/ToShip.vue", requires: "site.read" }], panels: [{ id: "facts", label: "Facts", file: "admin/Facts.vue", requires: "site.read", collections: ["posts"] }] }, '
    const withAdmin = (version: string, adminPlaces?: PluginPackageFile['adminPlaces']): PluginPackageFile => {
      const base = pkg(version, { visitorRoutes: ['GET /mine'], publicRoutes: ['GET /count'] })
      return { ...base, ...(adminPlaces ? { adminPlaces } : {}), files: { 'plugin.mjs': base.files['plugin.mjs']!.replace('server: {', `${admin}server: {`) } }
    }
    const listed = await importPluginPackages(unpackPluginPackages([withAdmin('2.0.0', { widgets: ['to-ship'], panels: ['posts'] })], join(root, 'places-listed')))
    expect(listed.refused).toEqual([])
    // The consent screen showed the widget only: the panel beside the posts was never shown, so the package does not load.
    const hiding = await importPluginPackages(unpackPluginPackages([withAdmin('2.0.1', { widgets: ['to-ship'] })], join(root, 'places-hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '2.0.1', reason: 'abilities', detail: expect.stringContaining('panels: posts') }])
    // A package built before the list existed shows in none.
    const old = await importPluginPackages(unpackPluginPackages([withAdmin('2.0.2')], join(root, 'places-old')))
    expect(old.refused).toEqual([{ name: 'wish-list', version: '2.0.2', reason: 'abilities', detail: expect.stringContaining('widgets: to-ship; panels: posts') }])
  })
})

describe('loading installed packages that build on other plugins (decision 0057)', () => {
  it('refuses a package whose manifest requires other plugins than its signed list says', async () => {
    const abilities = { visitorRoutes: ['GET /mine'], publicRoutes: ['GET /count'] }
    const requiring = (version: string, signed?: Record<string, string>): PluginPackageFile => {
      const base = pkg(version, abilities)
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
})

describe('deprecated names the loaded plugins use (decision 0057)', () => {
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
