import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModulePackageFile, ResolvedModulePackage } from '@shadestack/core/schema'
import { afterAll, describe, expect, it } from 'vitest'
import { importModulePackages, moduleDeprecationWarnings, moduleExperimentalNotices, unpackModulePackages } from '../../src/installed/module-packages.ts'

// A module.mjs that imports nothing, so it loads without the module hooks: one user route and one public route.
const code = [
  'const handler = async () => null',
  'export default { name: \'wish-list\', version: \'1.0.0\', description: \'Test only\', server: { routes: [',
  '  { method: \'GET\', path: \'/mine\', auth: \'user\', handler },',
  '  { method: \'GET\', path: \'/count\', auth: \'public\', rateLimit: { limit: 60, windowMs: 60000, key: \'ip\' }, handler }',
  '] } }'
].join('\n')
const line = (lines: string[]) => ({ need: 'required' as const, params: {}, lines })
/** What the module.mjs needs: its two routes, the user route also as `accounts`. */
const declared: ModulePackageFile['capabilities'] = { http: line(['GET /count (public)', 'GET /mine (user)']), accounts: line(['route GET /mine']) }

/** A format 3 test package: the manifest (files as hash refs) and the bytes by path, as `resolvePackage` returns. */
const pkg = (version: string, capabilities: ModulePackageFile['capabilities'] = declared, moduleMjs?: string): ResolvedModulePackage => {
  const content = Buffer.from((moduleMjs ?? code).replace('\'1.0.0\'', `'${version}'`), 'utf8')
  const hash = createHash('sha256').update(content).digest('hex')
  const manifest: ModulePackageFile = {
    format: 3,
    name: 'wish-list',
    version,
    shade: '*',
    description: 'Test only',
    capabilities,
    uses: [],
    dashPlaces: {},
    files: [{ path: 'module.mjs', hash, size: content.length }]
  }
  return { pkg: manifest, files: { 'module.mjs': content } }
}

/** A variant of a resolved package with different module.mjs bytes (the manifest's hash ref is recomputed). */
const withCode = (base: ResolvedModulePackage, moduleMjs: string): ResolvedModulePackage => {
  const content = Buffer.from(moduleMjs, 'utf8')
  const hash = createHash('sha256').update(content).digest('hex')
  return {
    pkg: { ...base.pkg, files: [{ path: 'module.mjs', hash, size: content.length }] },
    files: { 'module.mjs': content }
  }
}

/** A resolved package with a changed manifest field and recomputed module.mjs bytes. */
const variant = (base: ResolvedModulePackage, manifest: Partial<ModulePackageFile>, moduleMjs: string): ResolvedModulePackage => {
  const coded = withCode(base, moduleMjs)
  return { pkg: { ...coded.pkg, ...manifest }, files: coded.files }
}

const root = mkdtempSync(join(tmpdir(), 'shade-module-packages-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('loading installed packages (decisions 0011, 0009)', () => {
  it('refuses a package whose manifest needs more than its signed capabilities declare', async () => {
    const listed = await importModulePackages(unpackModulePackages([pkg('1.0.0')], join(root, 'listed')))
    expect(listed.refused).toEqual([])
    expect(listed.loaded.map(({ plugin }) => plugin.name)).toEqual(['wish-list'])

    // The admin consented to a public route only: the user route was never shown, so the package does not load.
    const hiding = await importModulePackages(unpackModulePackages([pkg('1.0.1', { http: line(['GET /count (public)']) })], join(root, 'hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '1.0.1', reason: 'capabilities', detail: expect.stringContaining('GET /mine (user)') }])

    // A package that declares nothing may do none of it.
    const none = await importModulePackages(unpackModulePackages([pkg('1.0.2', {})], join(root, 'none')))
    expect(none.refused).toEqual([{ name: 'wish-list', version: '1.0.2', reason: 'capabilities', detail: expect.stringContaining('GET /count (public)') }])
  })

  it('refuses a package whose manifest shows in more places of the admin than its signed list says (decision 0012)', async () => {
    const dash = 'dash: { widgets: [{ id: "to-ship", label: "To ship", file: "dash/ToShip.vue", requires: "content.read" }], panels: [{ id: "facts", label: "Facts", file: "dash/Facts.vue", requires: "content.read", collections: ["posts"] }] }, '
    const withDash = (version: string, dashPlaces: ModulePackageFile['dashPlaces'] = {}): ResolvedModulePackage => {
      // Its declaration names the places too (for information); here only the signed list of places differs.
      const base = pkg(version, { ...declared, dashPlaces: line(['panels posts', 'widgets to-ship']) })
      const moduleMjs = base.files['module.mjs']!.toString('utf8').replace('server: {', `${dash}server: {`)
      return variant(base, { dashPlaces }, moduleMjs)
    }
    const listed = await importModulePackages(unpackModulePackages([withDash('2.0.0', { widgets: ['to-ship'], panels: ['posts'] })], join(root, 'places-listed')))
    expect(listed.refused).toEqual([])
    // The consent screen showed the widget only: the panel beside the posts was never shown, so the package does not load.
    const hiding = await importModulePackages(unpackModulePackages([withDash('2.0.1', { widgets: ['to-ship'] })], join(root, 'places-hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '2.0.1', reason: 'capabilities', detail: expect.stringContaining('panels: posts') }])
    // A package whose list is empty shows in none.
    const none = await importModulePackages(unpackModulePackages([withDash('2.0.2')], join(root, 'places-none')))
    expect(none.refused).toEqual([{ name: 'wish-list', version: '2.0.2', reason: 'capabilities', detail: expect.stringContaining('widgets: to-ship; panels: posts') }])
  })
})

describe('loading installed packages that build on other modules (decision 0012)', () => {
  it('refuses a package whose manifest requires other modules than its signed list says', async () => {
    const requiring = (version: string, signed?: Record<string, string>): ResolvedModulePackage => {
      const base = pkg(version)
      const moduleMjs = base.files['module.mjs']!.toString('utf8').replace('server: {', 'requires: { shelf: \'^1.0.0\' }, server: {')
      return variant(base, signed ? { requires: signed } : {}, moduleMjs)
    }
    const listed = await importModulePackages(unpackModulePackages([requiring('3.0.0', { shelf: '^1.0.0' })], join(root, 'requires-listed')))
    expect(listed.refused).toEqual([])
    // Built by an older shade-module, or edited before signing: the consent never named shelf, nor whose collections it uses.
    const hiding = await importModulePackages(unpackModulePackages([requiring('3.0.1')], join(root, 'requires-hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '3.0.1', reason: 'requires', detail: expect.stringContaining('its module.mjs requires shelf ^1.0.0, its signed package none') }])
    // Another range than the one signed counts too.
    const other = await importModulePackages(unpackModulePackages([requiring('3.0.2', { shelf: '^2.0.0' })], join(root, 'requires-other')))
    expect(other.refused).toEqual([{ name: 'wish-list', version: '3.0.2', reason: 'requires', detail: expect.stringContaining('its signed package shelf ^2.0.0') }])
  })

  it('refuses a package whose manifest must find other data migrations done than its signed list says (decision 0002 point 9.2)', async () => {
    const contracting = (version: string, signed?: Record<string, number>): ResolvedModulePackage => {
      const base = pkg(version)
      const moduleMjs = base.files['module.mjs']!.toString('utf8').replace('server: {', 'contractAfter: { prices: 2 }, server: {')
      return variant(base, signed ? { contractAfter: signed } : {}, moduleMjs)
    }
    const listed = await importModulePackages(unpackModulePackages([contracting('5.0.0', { prices: 2 })], join(root, 'contract-listed')))
    expect(listed.refused).toEqual([])
    // Installing checked the signed marks: a manifest with others would skip that check.
    const hiding = await importModulePackages(unpackModulePackages([contracting('5.0.1')], join(root, 'contract-hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '5.0.1', reason: 'contract', detail: expect.stringContaining('its module.mjs must find prices 2 done, its signed package none') }])
    const other = await importModulePackages(unpackModulePackages([contracting('5.0.2', { prices: 1 })], join(root, 'contract-other')))
    expect(other.refused).toEqual([{ name: 'wish-list', version: '5.0.2', reason: 'contract', detail: expect.stringContaining('its signed package prices 1') }])
  })

  it('leaves out a package whose module.mjs throws when imported, or is another plugin, and still loads the rest', async () => {
    const named = (name: string, version: string) => code.replace(`'wish-list'`, `'${name}'`).replace(`'1.0.0'`, `'${version}'`)
    const throwing = withCode(pkg('4.0.0'), `throw new Error('broken at the top')`)
    const other = withCode(pkg('4.0.1'), named('someone-else', '4.0.1'))
    const fineBase = pkg('4.0.2')
    const fine = variant(fineBase, { name: 'wish-list-2' }, named('wish-list-2', '4.0.2'))
    const result = await importModulePackages(unpackModulePackages([throwing, other, fine], join(root, 'load')))
    expect(result.loaded.map(({ plugin }) => plugin.name)).toEqual(['wish-list-2'])
    expect(result.refused).toEqual([
      { name: 'wish-list', version: '4.0.0', reason: 'load', detail: 'its module.mjs failed to load (Error: broken at the top)' },
      { name: 'wish-list', version: '4.0.1', reason: 'load', detail: 'its module.mjs is not the wish-list plugin 4.0.1' }
    ])
  })
})

describe('deprecated names the loaded modules use (decision 0012)', () => {
  it('warns about each, naming the module: its manifest’s parts, and the SDK’s names its module.mjs imports', () => {
    const contract = {
      entries: {
        '@shadestack/module-sdk/server': { listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '0.1.0', use: 'findEntries' } }, findEntries: { since: '0.1.0', kind: 'value' } },
        'manifest': { services: { since: '0.1.0', kind: 'part', deprecated: { in: '0.1.0' } } }
      },
      releases: {}
    }
    const bundled = withCode(pkg('1.0.0'), `import { listEntries, findEntries } from "@shadestack/module-sdk/server";\n${code}`)
    const plugin = { name: 'wish-list', version: '1.0.0', description: 'Test only', services: ['email'] }
    expect(moduleDeprecationWarnings([{ plugin, pkg: bundled.pkg, files: bundled.files }, { plugin: { name: 'from-folder', version: '1.0.0', description: 'x' } }], contract)).toEqual([
      'The wish-list module uses the manifest part "services", deprecated since SHADE 0.1.0. It keeps working until at least SHADE 0.2.0.',
      'The wish-list module uses listEntries from @shadestack/module-sdk/server, deprecated since SHADE 0.1.0; use findEntries instead. It keeps working until at least SHADE 0.2.0.'
    ])
    // SHADE's own contract deprecates nothing yet.
    expect(moduleDeprecationWarnings([{ plugin, pkg: bundled.pkg, files: bundled.files }])).toEqual([])
  })
})

describe('experimental manifest parts the loaded modules use (decision 0012 point 6)', () => {
  it('gives a notice for each plugin that sets any, naming it and them, from SHADE\'s own contract', () => {
    const shop = { name: 'shop', version: '1.0.0', description: 'Test only', alerts: { rules: [] } }
    const plain = { name: 'plain', version: '1.0.0', description: 'Test only' }
    expect(moduleExperimentalNotices([{ plugin: shop }, { plugin: plain }])).toEqual([
      'The shop module uses the experimental manifest part "alerts". It may change in a minor version of SHADE.'
    ])
  })
})
