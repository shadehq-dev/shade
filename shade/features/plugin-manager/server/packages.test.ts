import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { buildPluginPackage, signPluginPackage, type PluginPackage } from '../../../plugin-sdk/tools/package'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { loadDevPlugins } from '../../../platform/plugins/dev'
import { importedModules, inspectPluginPackage, installPluginPackage, latestRestartRequest, listPluginPackages, pluginPackageFile, pluginPackagesAdmin, pluginPackagesForStart, pluginPackagesSite, removePluginPackage, requestRestart, type LoadedPluginPackage } from './packages'
import { generatePluginKeys } from './signatures'

const probe = fileURLToPath(new URL('../../../platform/plugins/fixtures/dev-probe', import.meta.url))

describe('importedModules', () => {
  it('finds the bare modules a bundle imports, not its relative ones', () => {
    const code = 'import { a } from "@shadecms/plugin-sdk/server";\nimport "zod";\nexport { b } from \'drizzle-orm\';\nconst c = await import("left-pad");\nimport d from "./local.mjs"'
    expect(importedModules(code)).toEqual(['@shadecms/plugin-sdk/server', 'drizzle-orm', 'left-pad', 'zod'])
    // Words in strings are not imports, nor is a multi-line import's list.
    const tricky = [
      'import {',
      '  a,',
      '  b',
      '} from "zod/v4";',
      'const from = dutch ? "vanaf " : "from ";',
      'const text = "import this from \'nowhere\'"'
    ].join('\n')
    expect(importedModules(tricky)).toEqual(['zod/v4'])
  })
})

describe('a loaded package’s admin screens and site part (roadmap 15.3)', () => {
  let loaded: LoadedPluginPackage[]
  const as = (role: 'admin' | 'editor' | null): ServiceContext => ({
    db: undefined as never,
    actor: role ? { id: 'u1', role, name: 'Ann' } : null,
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  beforeAll(async () => {
    const dir = fileURLToPath(new URL('../../../platform/plugins/fixtures/package-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    loaded = [{ plugin: dev!.plugin, pkg: await buildPluginPackage(dir) }]
  }, 60_000)

  it('tells the admin its pages, sidebar, actions, texts and stylesheet, with the URLs of its compiled files', () => {
    expect(() => pluginPackagesAdmin(as(null), loaded)).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
    expect(pluginPackagesAdmin(as('editor'), loaded)).toEqual([{
      name: 'dev-probe',
      version: '0.0.1',
      pages: [{ path: '/plugins/dev-probe/probe', name: 'dev-probe', module: '/api/plugins/packages/dev-probe/0.0.1/admin-dist/admin/ProbePage.mjs' }],
      sidebar: [{ label: 'devProbe.sidebar', icon: 'i-lucide-flask-conical', to: '/plugins/dev-probe/probe', requires: 'dev-probe.read' }],
      permissions: { actions: ['dev-probe.read'], grants: {} },
      collections: [expect.objectContaining({ slug: 'dev-probe-items', labels: { singular: 'Probe item', plural: 'Probe items' } })],
      messages: { en: { devProbe: expect.objectContaining({ title: 'Probe page' }) }, nl: { devProbe: expect.objectContaining({ title: 'Proefpagina' }) } },
      labels: { nl: expect.objectContaining({ 'Hello': 'Hallo', 'Probe items': 'Proefitems' }) },
      errors: {},
      style: '/api/plugins/packages/dev-probe/0.0.1/admin-dist/style.css'
    }])
  })

  it('serves only the compiled admin files of the version this process runs', () => {
    expect(pluginPackageFile(as('editor'), loaded, 'dev-probe', '0.0.1', 'admin-dist/admin/ProbePage.mjs')).toMatchObject({ type: 'text/javascript; charset=utf-8', contents: expect.stringContaining('__shadeAdmin') })
    expect(pluginPackageFile(as('editor'), loaded, 'dev-probe', '0.0.1', 'admin-dist/style.css').type).toBe('text/css; charset=utf-8')
    for (const [version, path] of [['0.0.2', 'admin-dist/style.css'], ['0.0.1', 'plugin.mjs'], ['0.0.1', 'admin-dist/missing.mjs']] as const) {
      expect(() => pluginPackageFile(as('admin'), loaded, 'dev-probe', version, path)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }))
    }
    expect(() => pluginPackageFile(as(null), loaded, 'dev-probe', '0.0.1', 'admin-dist/style.css')).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  })

  it('gives the site build its site and shared sources, not its server code', () => {
    const [site] = pluginPackagesSite(as('editor'), loaded)
    expect(site).toMatchObject({ name: 'dev-probe', version: '0.0.1' })
    expect(Object.keys(site!.files).sort()).toEqual(['shared/block.ts', 'shared/collections.ts', 'site/Hello.astro', 'site/index.ts'])
    expect(() => pluginPackagesSite(as(null), loaded)).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  })
})

describe.skipIf(!TEST_DATABASE_URL)('plugin packages with full access (decision 0044)', () => {
  let test: TestDatabase
  let pkg: PluginPackage
  const keys = generatePluginKeys()
  const other = generatePluginKeys()
  const trustedPluginKeys = [{ name: 'rg-digital', publicKey: keys.publicKey }]

  const ctx = (role: 'admin' | 'editor' = 'admin', trusted = trustedPluginKeys): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    trustedPluginKeys: trusted
  })
  const signed = (changes: Partial<PluginPackage> = {}) => signPluginPackage({ ...pkg, ...changes }, keys.privateKeyPem, 'rg-digital')

  beforeAll(async () => {
    test = await createTestDatabase()
    pkg = await buildPluginPackage(probe)
  }, 60_000)
  afterAll(async () => {
    await test.drop()
  })

  it('installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares', async () => {
    await expect(inspectPluginPackage(ctx(), pkg)).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/signed with a trusted key/) })
    await expect(inspectPluginPackage(ctx(), signPluginPackage(pkg, other.privateKeyPem, 'someone'))).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/"someone", a key this instance does not trust/) })
    await expect(inspectPluginPackage(ctx(), signed({ shade: '^99.0.0' }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'shade', message: expect.stringMatching(/works with SHADE \^99\.0\.0/) }] })
    const leftPad = signed({ files: { ...pkg.files, 'plugin.mjs': `import pad from "left-pad";\n${pkg.files['plugin.mjs']}` } })
    await expect(inspectPluginPackage(ctx(), leftPad)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: expect.stringMatching(/doesn't share: left-pad/) }] })
    const tampered = { ...signed(), description: 'Changed after signing' }
    await expect(inspectPluginPackage(ctx(), tampered)).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/changed after it was signed/) })
    await expect(inspectPluginPackage(ctx(), { ...signed(), files: { '../x.mjs': '' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(inspectPluginPackage(ctx('editor'), signed())).rejects.toMatchObject({ code: 'FORBIDDEN' })

    expect(await inspectPluginPackage(ctx(), signed())).toEqual({ name: 'dev-probe', version: '0.0.1', description: 'Loaded from a folder', shade: '*', signedBy: 'rg-digital', replaces: null, previousVersion: null })
  })

  it('takes effect after a restart: listed as waiting until this process runs that version', async () => {
    await installPluginPackage(ctx(), signed())
    expect(await listPluginPackages(ctx(), {})).toMatchObject({ restartPending: true, packages: [{ name: 'dev-probe', version: '0.0.1', signedBy: 'rg-digital', active: false }] })
    expect(await listPluginPackages(ctx(), { 'dev-probe': '0.0.1' })).toMatchObject({ restartPending: false, packages: [{ active: true }] })

    const update = signed({ version: '0.0.2' })
    expect(await installPluginPackage(ctx(), update)).toMatchObject({ replaces: 'installed', previousVersion: '0.0.1' })
    expect(await listPluginPackages(ctx(), { 'dev-probe': '0.0.1' })).toMatchObject({ restartPending: true, packages: [{ version: '0.0.2', active: false }] })

    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.map(entry => entry.summary)).toEqual(expect.arrayContaining([
      'Installed the dev-probe package 0.0.1 (full access, signed by rg-digital)',
      'Updated the dev-probe package from 0.0.1 to 0.0.2 (full access, signed by rg-digital)'
    ]))
  })

  it('loads at start only what still checks out against the trusted keys', async () => {
    expect((await pluginPackagesForStart(test.db, trustedPluginKeys)).packages.map(item => `${item.name}@${item.version}`)).toEqual(['dev-probe@0.0.2'])
    const later = await pluginPackagesForStart(test.db, [{ name: 'rg-digital', publicKey: other.publicKey }])
    expect(later.packages).toEqual([])
    expect(later.skipped).toEqual([{ name: 'dev-probe', reason: expect.stringMatching(/changed after it was signed|does not match/) }])
  })

  it('removes a package, which stops after a restart, and restarts on request', async () => {
    // A removed package doesn't stay on (architecture review, bug 7); its settings stay.
    await test.db.insert(tables.plugins).values({ name: 'dev-probe', enabled: true, settings: { kept: true } })
    await removePluginPackage(ctx(), 'dev-probe')
    expect(await test.db.select({ enabled: tables.plugins.enabled, settings: tables.plugins.settings }).from(tables.plugins).where(eq(tables.plugins.name, 'dev-probe')))
      .toEqual([{ enabled: false, settings: { kept: true } }])
    await expect(removePluginPackage(ctx(), 'dev-probe')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await listPluginPackages(ctx(), { 'dev-probe': '0.0.2' })).toEqual({ packages: [], restartPending: true })

    expect(await latestRestartRequest(test.db)).toBeNull()
    await expect(requestRestart(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const { requestedAt } = await requestRestart(ctx())
    expect((await latestRestartRequest(test.db))?.toISOString()).toBe(requestedAt)
  })
})
