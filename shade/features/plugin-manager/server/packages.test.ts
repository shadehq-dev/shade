import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { pluginActor } from '../../../platform/actor'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { buildPluginPackage, signPluginPackage, type PluginPackage } from '../../../plugin-sdk/tools/package'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { loadDevPlugins } from '../../../platform/plugins/dev'
import { importedModules, inspectPluginPackage, installPluginPackage, latestRestartRequest, listPluginPackages, pluginPackageFile, pluginPackagesAdmin, pluginPackagesForStart, pluginPackagesSite, removePluginPackage, requestRestart, unlistedAbilities, unlistedAdminPlaces, type LoadedPluginPackage } from './packages'
import { generatePluginKeys } from './signatures'

const probe = fileURLToPath(new URL('../../../platform/plugins/fixtures/dev-probe', import.meta.url))

describe('importedModules', () => {
  it('finds the bare modules a bundle imports, not its relative ones', () => {
    const code = 'import { a } from "@shadestack/plugin-sdk/server";\nimport "zod";\nexport { b } from \'drizzle-orm\';\nconst c = await import("left-pad");\nimport d from "./local.mjs"'
    expect(importedModules(code)).toEqual(['@shadestack/plugin-sdk/server', 'drizzle-orm', 'left-pad', 'zod'])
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

describe('a package’s list of what it can do, against its manifest (decision 0011)', () => {
  it('finds what the manifest can do that the signed list leaves out, so the API refuses to load it', async () => {
    const dir = fileURLToPath(new URL('../../../platform/plugins/fixtures/visitor-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    const pkg = await buildPluginPackage(dir)
    expect(unlistedAbilities(dev!.plugin, pkg)).toEqual({})
    // A list that hides the visitor routes and the visitors' table, as a hand-made package could.
    const hiding = { ...pkg, abilities: { ...pkg.abilities, visitorRoutes: ['GET /notes'], visitorTables: [] } }
    expect(unlistedAbilities(dev!.plugin, hiding)).toEqual({
      visitorRoutes: ['DELETE /notes/:id', 'GET /members/ping (ping)', 'GET /tasks (tasks.read)', 'POST /groups (tasks.manage)', 'POST /notes'],
      visitorTables: ['visitor_probe_notes']
    })
    // A list that hides an ability of a group, what a group assigns, or a shared group (decision 0011).
    const groups = pkg.abilities!.visitorGroups!
    expect(groups).toEqual(expect.arrayContaining(['keeper assigns helper', 'keeper per places', 'keeper: tasks.manage', 'keeper: tasks.read', 'helper: tasks.read', 'member: ping']))
    expect(pkg.abilities!.sharedVisitorGroups).toEqual(['helper'])
    const quiet = { ...pkg, abilities: { ...pkg.abilities, visitorGroups: groups.filter(line => line !== 'keeper assigns helper' && line !== 'keeper: tasks.manage'), sharedVisitorGroups: [] } }
    expect(unlistedAbilities(dev!.plugin, quiet)).toEqual({ visitorGroups: ['keeper assigns helper', 'keeper: tasks.manage'], sharedVisitorGroups: ['helper'] })
    // A package made before the list existed may do none of it.
    const { abilities: _none, ...old } = pkg
    expect(unlistedAbilities(dev!.plugin, old)).toEqual(pkg.abilities)
    // Listing more than the manifest does is no problem: the admin consented to more.
    expect(unlistedAbilities(dev!.plugin, { ...pkg, abilities: { ...pkg.abilities, jobs: ['sync'] } })).toEqual({})
  }, 60_000)

  it('lists what the plugin’s own actor may do, and refuses code that does more than its signed list (decision 0008)', async () => {
    const dir = fileURLToPath(new URL('../../../platform/plugins/fixtures/content-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    const pkg = await buildPluginPackage(dir)
    expect(pkg.abilities).toEqual({
      jobs: ['write-post'],
      publicRoutes: ['GET /posts', 'POST /posts', 'POST /posts/:id/publish'],
      uses: ['collections.entry-probe-posts.create', 'collections.entry-probe-posts.read'],
      visitorRoutes: ['GET /mine']
    })
    expect(unlistedAbilities(dev!.plugin, pkg)).toEqual({})
    // A signed list that leaves out a grant its manifest declares: the API leaves the package out.
    expect(unlistedAbilities(dev!.plugin, { ...pkg, abilities: { ...pkg.abilities, uses: ['collections.entry-probe-posts.read'] } })).toEqual({ uses: ['collections.entry-probe-posts.create'] })
  }, 60_000)

  it('lists receiving form submissions, and refuses code that receives them when its signed list does not say so (decision 0010)', async () => {
    const dir = fileURLToPath(new URL('../../../platform/plugins/fixtures/lead-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    const pkg = await buildPluginPackage(dir)
    // `shade-plugin build` writes it into the list the signature covers.
    expect(pkg.abilities).toEqual({ formSubmissions: ['onSubmission'] })
    expect(unlistedAbilities(dev!.plugin, pkg)).toEqual({})
    const { abilities: _none, ...old } = pkg
    expect(unlistedAbilities(dev!.plugin, old)).toEqual({ formSubmissions: ['onSubmission'] })
  }, 60_000)

  it('lists where it shows in the admin, and finds the places its signed list leaves out (decision 0009)', async () => {
    const dir = fileURLToPath(new URL('../../../platform/plugins/fixtures/slot-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    const pkg = await buildPluginPackage(dir)
    expect(pkg.adminPlaces).toEqual({ widgets: ['admins', 'broken', 'everyone'], panels: ['forms'], settings: ['broken', 'general'] })
    expect(unlistedAdminPlaces(dev!.plugin, pkg)).toEqual({})
    expect(unlistedAdminPlaces(dev!.plugin, { ...pkg, adminPlaces: { widgets: ['everyone'] } })).toEqual({ widgets: ['admins', 'broken'], panels: ['forms'], settings: ['broken', 'general'] })
    const { adminPlaces: _none, ...old } = pkg
    expect(unlistedAdminPlaces(dev!.plugin, old)).toEqual(pkg.adminPlaces)
  }, 60_000)
})

describe('a loaded package’s admin screens and site part (roadmap 15.3)', () => {
  let loaded: LoadedPluginPackage[]
  const as = (role: 'admin' | 'editor' | 'plugin' | null): ServiceContext => ({
    db: undefined as never,
    actor: role === 'plugin' ? pluginActor('dev-probe') : role ? { id: 'u1', role, name: 'Ann' } : null,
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
    expect(() => pluginPackagesAdmin(as('plugin'), loaded)).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(pluginPackagesAdmin(as('editor'), loaded)).toEqual([{
      name: 'dev-probe',
      version: '0.0.1',
      pages: [{ path: '/plugins/dev-probe/probe', name: 'dev-probe', module: '/api/plugins/packages/dev-probe/0.0.1/admin-dist/admin/ProbePage.mjs' }],
      sidebar: [{ label: 'devProbe.sidebar', icon: 'i-lucide-flask-conical', to: '/plugins/dev-probe/probe', requires: 'dev-probe.read' }],
      // Its places on the dashboard, in the entry editor and on Settings (decision 0009): none.
      sidebarGroup: null,
      widgets: [],
      panels: [],
      settings: [],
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
    // A plugin acting as itself is nobody signed in (decision 0008).
    expect(() => pluginPackageFile(as('plugin'), loaded, 'dev-probe', '0.0.1', 'admin-dist/style.css')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
  })

  it('gives the site build its site and shared sources, not its server code', () => {
    const [site] = pluginPackagesSite(as('editor'), loaded)
    expect(site).toMatchObject({ name: 'dev-probe', version: '0.0.1' })
    expect(Object.keys(site!.files).sort()).toEqual(['shared/block.ts', 'shared/collections.ts', 'site/Hello.astro', 'site/index.ts'])
    expect(() => pluginPackagesSite(as(null), loaded)).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  })
})

describe.skipIf(!TEST_DATABASE_URL)('plugin packages with full access (decision 0007)', () => {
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

    expect(await inspectPluginPackage(ctx(), signed())).toEqual({
      name: 'dev-probe',
      version: '0.0.1',
      description: 'Loaded from a folder',
      shade: '*',
      signedBy: 'rg-digital',
      replaces: null,
      previousVersion: null,
      // What the consent screen lists (decision 0008): a new install asks for all of it.
      abilities: { publicRoutes: ['GET /hello'] },
      newAbilities: { publicRoutes: ['GET /hello'] },
      asksForMore: true,
      // Where it shows in the admin besides its pages (decision 0009): nowhere.
      adminPlaces: {},
      newAdminPlaces: {},
      // It builds on no other plugin (decision 0009).
      requires: [],
      sharedUses: []
    })
    // A list of a kind this SHADE doesn't know could not be shown: refused (even when signed).
    await expect(inspectPluginPackage(ctx(), signed({ abilities: { mindReading: ['all'] } as never }))).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('installs only with consent to what it can do, and asks again when an update can do more (decision 0008)', async () => {
    // Without the admin agreeing to its public route, nothing is installed.
    await expect(installPluginPackage(ctx(), signed())).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'acceptAbilities', message: 'Not agreed to: publicRoutes GET /hello' }] })
    await expect(installPluginPackage(ctx(), signed(), { visitorRoutes: ['GET /hello'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await test.db.$count(tables.pluginPackages)).toBe(0)
  })

  it('takes effect after a restart: listed as waiting until this process runs that version', async () => {
    await installPluginPackage(ctx(), signed(), pkg.abilities)
    expect(await listPluginPackages(ctx(), {})).toMatchObject({ restartPending: true, packages: [{ name: 'dev-probe', version: '0.0.1', signedBy: 'rg-digital', active: false }] })
    expect(await listPluginPackages(ctx(), { 'dev-probe': '0.0.1' })).toMatchObject({ restartPending: false, packages: [{ active: true }] })

    // The same abilities as the installed version: nothing new to agree to.
    const update = signed({ version: '0.0.2' })
    expect(await inspectPluginPackage(ctx(), update)).toMatchObject({ newAbilities: {}, asksForMore: false })
    expect(await installPluginPackage(ctx(), update)).toMatchObject({ replaces: 'installed', previousVersion: '0.0.1' })
    expect(await listPluginPackages(ctx(), { 'dev-probe': '0.0.1' })).toMatchObject({ restartPending: true, packages: [{ version: '0.0.2', active: false }] })

    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.map(entry => entry.summary)).toEqual(expect.arrayContaining([
      'Installed the dev-probe package 0.0.1 (full access, signed by rg-digital)',
      'Updated the dev-probe package from 0.0.1 to 0.0.2 (full access, signed by rg-digital)'
    ]))
    expect(audit.find(entry => entry.summary.startsWith('Installed'))?.meta).toMatchObject({ abilities: { publicRoutes: ['GET /hello'] } })

    // An update that can do more: what is new is marked, and installing needs consent to it.
    const more = signed({ version: '0.0.3', abilities: { publicRoutes: ['GET /hello'], visitorRoutes: ['GET /mine'], personalData: ['wishes'] } })
    expect(await inspectPluginPackage(ctx(), more)).toMatchObject({ previousVersion: '0.0.2', asksForMore: true, newAbilities: { visitorRoutes: ['GET /mine'], personalData: ['wishes'] } })
    await expect(installPluginPackage(ctx(), more)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: visitorRoutes GET /mine; personalData wishes' }] })
    // The consent for the version before does not cover it.
    await expect(installPluginPackage(ctx(), more, pkg.abilities)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await listPluginPackages(ctx(), {})).packages[0]?.version).toBe('0.0.2')
    expect(await installPluginPackage(ctx(), more, { publicRoutes: ['GET /hello'], visitorRoutes: ['GET /mine'], personalData: ['wishes'] })).toMatchObject({ version: '0.0.3' })
    // Back to a version that can do less: nothing to agree to.
    expect(await installPluginPackage(ctx(), update)).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('asks again when an update’s own actor may do more (decision 0008)', async () => {
    const grants = signed({ version: '0.0.4', abilities: { publicRoutes: ['GET /hello'], uses: ['collections.posts.read', 'media.read'] } })
    expect(await inspectPluginPackage(ctx(), grants)).toMatchObject({ asksForMore: true, newAbilities: { uses: ['collections.posts.read', 'media.read'] } })
    await expect(installPluginPackage(ctx(), grants, pkg.abilities)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: uses collections.posts.read, media.read' }] })
    expect(await installPluginPackage(ctx(), grants, { publicRoutes: ['GET /hello'], uses: ['collections.posts.read', 'media.read'] })).toMatchObject({ version: '0.0.4' })
    // One more grant: only it is new, and only it needs agreeing to again.
    const publish = signed({ version: '0.0.5', abilities: { publicRoutes: ['GET /hello'], uses: ['collections.posts.publish', 'collections.posts.read', 'media.read'] } })
    expect(await inspectPluginPackage(ctx(), publish)).toMatchObject({ newAbilities: { uses: ['collections.posts.publish'] } })
    await expect(installPluginPackage(ctx(), publish, { publicRoutes: ['GET /hello'], uses: ['collections.posts.read', 'media.read'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Back to the version the next tests expect.
    expect(await installPluginPackage(ctx(), signed({ version: '0.0.2' }))).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('asks again when an update adds a visitor group, an ability of one, or widens what a group assigns (decision 0011)', async () => {
    const staff = ['staff', 'staff per locations', 'staff: bookings.read']
    const groups = signed({ version: '0.0.9', abilities: { publicRoutes: ['GET /hello'], visitorGroups: staff } })
    expect(await inspectPluginPackage(ctx(), groups)).toMatchObject({ asksForMore: true, newAbilities: { visitorGroups: staff } })
    await expect(installPluginPackage(ctx(), groups, pkg.abilities)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: visitorGroups staff, staff per locations, staff: bookings.read' }] })
    expect(await installPluginPackage(ctx(), groups, { publicRoutes: ['GET /hello'], visitorGroups: staff })).toMatchObject({ version: '0.0.9' })
    // A new ability of the group, then a manager who assigns staff: only that is new, and needs agreeing to again.
    const ability = signed({ version: '0.0.10', abilities: { publicRoutes: ['GET /hello'], visitorGroups: [...staff, 'staff: bookings.cancel'] } })
    expect(await inspectPluginPackage(ctx(), ability)).toMatchObject({ asksForMore: true, newAbilities: { visitorGroups: ['staff: bookings.cancel'] } })
    await expect(installPluginPackage(ctx(), ability, { publicRoutes: ['GET /hello'], visitorGroups: staff })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: visitorGroups staff: bookings.cancel' }] })
    const assigns = signed({ version: '0.0.11', abilities: { publicRoutes: ['GET /hello'], visitorGroups: [...staff, 'manager', 'manager assigns staff'], sharedVisitorGroups: ['staff'] } })
    expect(await inspectPluginPackage(ctx(), assigns)).toMatchObject({ newAbilities: { visitorGroups: ['manager', 'manager assigns staff'], sharedVisitorGroups: ['staff'] } })
    await expect(installPluginPackage(ctx(), assigns, { publicRoutes: ['GET /hello'], visitorGroups: staff })).rejects.toMatchObject({ code: 'VALIDATION' })
    // An update with fewer: nothing to agree to. Back to the version the next tests expect.
    expect(await installPluginPackage(ctx(), signed({ version: '0.0.2' }))).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('lists where an update shows in the admin for information, and asks nothing again for it (decision 0009)', async () => {
    const places = signed({ version: '0.0.7', adminPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] } })
    expect(await inspectPluginPackage(ctx(), places)).toMatchObject({
      previousVersion: '0.0.2',
      adminPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] },
      newAdminPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] },
      newAbilities: {},
      asksForMore: false
    })
    // Run with the editor's own rights, they reach no new data: nothing more to agree to.
    expect(await installPluginPackage(ctx(), places)).toMatchObject({ version: '0.0.7' })
    expect(await inspectPluginPackage(ctx(), signed({ version: '0.0.8', adminPlaces: { widgets: ['to-ship', 'today'], panels: ['forms'], settings: ['general'] } }))).toMatchObject({ newAdminPlaces: { widgets: ['today'] } })
    // A list of a kind this SHADE doesn't know could not be shown: refused.
    await expect(inspectPluginPackage(ctx(), signed({ adminPlaces: { toolbar: ['x'] } as never }))).rejects.toMatchObject({ code: 'VALIDATION' })
    // Back to the version the next tests expect.
    expect(await installPluginPackage(ctx(), signed({ version: '0.0.2' }))).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('lists receiving form submissions on the consent, and asks again when an update starts to (decision 0010)', async () => {
    const leads = signed({ version: '0.0.6', abilities: { publicRoutes: ['GET /hello'], formSubmissions: ['onSubmission'] } })
    expect(await inspectPluginPackage(ctx(), leads)).toMatchObject({
      abilities: { publicRoutes: ['GET /hello'], formSubmissions: ['onSubmission'] },
      previousVersion: '0.0.2',
      asksForMore: true,
      newAbilities: { formSubmissions: ['onSubmission'] }
    })
    await expect(installPluginPackage(ctx(), leads, pkg.abilities)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: formSubmissions onSubmission' }] })
    expect(await installPluginPackage(ctx(), leads, { publicRoutes: ['GET /hello'], formSubmissions: ['onSubmission'] })).toMatchObject({ version: '0.0.6' })
    // Back to the version the next tests expect.
    expect(await installPluginPackage(ctx(), signed({ version: '0.0.2' }))).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0009)', async () => {
    const shelf = (version: string, shared: string[]) => signed({ name: 'shelf', version, abilities: { sharedCollections: shared } })
    const reader = (version: string, uses: string[], range = '^1.0.0') => signed({ name: 'reader', version, requires: { shelf: range }, abilities: { uses } })

    // Before the plugin it builds on is installed: refused, naming both.
    await expect(inspectPluginPackage(ctx(), reader('0.1.0', ['collections.shelf-items.read']))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: 'reader requires shelf ^1.0.0: install shelf first' }] })

    // Sharing a collection is on the provider's consent, and asks again when an update shares more.
    expect(await inspectPluginPackage(ctx(), shelf('1.2.0', ['shelf-items']))).toMatchObject({ abilities: { sharedCollections: ['shelf-items'] }, asksForMore: true })
    await installPluginPackage(ctx(), shelf('1.2.0', ['shelf-items']), { sharedCollections: ['shelf-items'] })
    expect(await inspectPluginPackage(ctx(), shelf('1.3.0', ['shelf-items', 'shelf-notes']))).toMatchObject({ asksForMore: true, newAbilities: { sharedCollections: ['shelf-notes'] } })

    // The consent names the plugin it builds on, and which of its shared collections its own actor uses.
    expect(await inspectPluginPackage(ctx(), reader('0.1.0', ['collections.shelf-items.read', 'collections.posts.read']))).toMatchObject({
      requires: [{ name: 'shelf', range: '^1.0.0', installed: '1.2.0' }],
      sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['read'] }],
      newAbilities: { uses: ['collections.posts.read', 'collections.shelf-items.read'] }
    })
    // A collection the other plugin does not share, or a version it does not work with: refused, naming both.
    await expect(inspectPluginPackage(ctx(), reader('0.1.0', ['collections.shelf-notes.read']))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'abilities.uses', message: 'reader uses collections.shelf-notes.read, a collection of shelf that shelf does not share' }] })
    await expect(inspectPluginPackage(ctx(), reader('0.1.0', [], '^3.0.0'))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: 'reader requires shelf ^3.0.0, and shelf 1.2.0 is installed' }] })
    // A range that isn't within one major version of shelf: refused, even though shelf 1.2.0 lies in it.
    for (const range of ['*', '>=1.0.0', '>=1.0.0 <3.0.0', '^1.0.0 || ^2.0.0']) {
      await expect(inspectPluginPackage(ctx(), reader('0.1.0', [], range)), range).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: expect.stringContaining(`Plugin "reader" requires "shelf" "${range}": a plugin requires another with a range within one major version of it`) }] })
    }

    await installPluginPackage(ctx(), reader('0.1.0', ['collections.shelf-items.read']), { uses: ['collections.shelf-items.read'] })
    // An update that starts using more of a shared collection asks again, like any new grant.
    const more = reader('0.2.0', ['collections.shelf-items.create', 'collections.shelf-items.read'])
    expect(await inspectPluginPackage(ctx(), more)).toMatchObject({ asksForMore: true, newAbilities: { uses: ['collections.shelf-items.create'] }, sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['create', 'read'] }] })
    await expect(installPluginPackage(ctx(), more, { uses: ['collections.shelf-items.read'] })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'acceptAbilities', message: 'Not agreed to: uses collections.shelf-items.create' }] })

    // An update of the plugin built on that the installed one does not work with: refused, naming the one that needs it.
    await expect(inspectPluginPackage(ctx(), shelf('2.0.0', ['shelf-items']))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'version', message: 'reader requires shelf ^1.0.0; this is 2.0.0' }] })
    // An update that stops sharing a collection an installed plugin uses (the API would leave that plugin out at start).
    await expect(inspectPluginPackage(ctx(), shelf('1.3.0', []))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'abilities.sharedCollections', message: 'reader uses collections.shelf-items.read, which shelf 1.3.0 does not share' }] })
    // A collection of an installed plugin it does not require: refused, naming both.
    await expect(inspectPluginPackage(ctx(), signed({ name: 'stranger', version: '0.1.0', abilities: { uses: ['collections.shelf-items.read'] } }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'abilities.uses', message: 'stranger uses collections.shelf-items.read, a collection of shelf, which stranger does not require' }] })

    // The audit records what it builds on and which shared collections it uses.
    const installs = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'plugins.install'))
    expect(installs.find(entry => entry.targetId === 'reader')?.meta).toMatchObject({ requires: { shelf: '^1.0.0' }, sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['read'] }] })

    // Whose collection it is comes from what the plugins share, not only from the slug: shelf may name one
    // shelf-extra-books, and a plugin requiring both shelf and shelf-extra uses it as shelf's.
    await installPluginPackage(ctx(), shelf('1.2.1', ['shelf-extra-books', 'shelf-items']), { sharedCollections: ['shelf-extra-books'] })
    await installPluginPackage(ctx(), signed({ name: 'shelf-extra', version: '1.0.0', abilities: {} }))
    expect(await inspectPluginPackage(ctx(), signed({ name: 'both', version: '0.1.0', requires: { 'shelf': '^1.0.0', 'shelf-extra': '^1.0.0' }, abilities: { uses: ['collections.shelf-extra-books.read'] } }))).toMatchObject({
      sharedUses: [{ plugin: 'shelf', collection: 'shelf-extra-books', actions: ['read'] }]
    })

    // A plugin named constructor is no one's requirement unless named (a plain object's lookup would find Object).
    expect(await inspectPluginPackage(ctx(), signed({ name: 'constructor', version: '0.1.0', abilities: {} }))).toMatchObject({ name: 'constructor', requires: [] })

    // Back to the packages the next tests expect.
    await removePluginPackage(ctx(), 'reader')
    await removePluginPackage(ctx(), 'shelf-extra')
    await removePluginPackage(ctx(), 'shelf')
  })

  it('loads at start only what still checks out against the trusted keys', async () => {
    expect((await pluginPackagesForStart(test.db, trustedPluginKeys)).packages.map(item => `${item.name}@${item.version}`)).toEqual(['dev-probe@0.0.2'])
    const later = await pluginPackagesForStart(test.db, [{ name: 'rg-digital', publicKey: other.publicKey }])
    expect(later.packages).toEqual([])
    expect(later.skipped).toEqual([{ name: 'dev-probe', version: '0.0.2', reason: 'signature', detail: 'Not signed by rg-digital as it is now' }])
  })

  it('says why it left a package out at start, on the Plugins screen too, and asks no restart for it', async () => {
    // Stored as they would be by an older SHADE or by hand: each fails one check.
    const broken = {
      'old-shade': signed({ name: 'old-shade', shade: '^99.0.0' }),
      'pads-left': signed({ name: 'pads-left', files: { ...pkg.files, 'plugin.mjs': `import pad from "left-pad";\n${pkg.files['plugin.mjs']}` } }),
      'not-signed': { ...pkg, name: 'not-signed' },
      'not-a-package': { format: 2, name: 'not-a-package' }
    }
    await test.db.insert(tables.pluginPackages).values(Object.entries(broken).map(([name, file]) => ({ name, version: '0.0.1', package: file as Record<string, unknown>, signedBy: 'rg-digital' })))
    try {
      const { packages, skipped } = await pluginPackagesForStart(test.db, trustedPluginKeys)
      expect(packages.map(item => item.name)).toEqual(['dev-probe'])
      expect(skipped).toEqual([
        { name: 'not-a-package', version: '0.0.1', reason: 'invalid', detail: expect.any(String) },
        { name: 'not-signed', version: '0.0.1', reason: 'signature', detail: 'Only packages signed with a trusted key can be installed with full access' },
        { name: 'old-shade', version: '0.0.1', reason: 'shade', detail: expect.stringMatching(/^This package works with SHADE \^99\.0\.0; this is SHADE /) },
        { name: 'pads-left', version: '0.0.1', reason: 'modules', detail: 'This package imports modules this SHADE doesn\'t share: left-pad' }
      ])

      // The API passes them on as it left them out (the abilities check is its own: apps/api/src/plugin-packages.ts).
      const leftOut = { ...Object.fromEntries(skipped.map(({ name, ...why }) => [name, why])), 'dev-probe': { version: '0.0.2', reason: 'abilities' as const, detail: 'its plugin.mjs can do more' } }
      const listed = await listPluginPackages(ctx(), {}, leftOut)
      expect(listed.packages.map(item => [item.name, item.active, item.leftOut?.reason ?? null])).toEqual([
        ['dev-probe', false, 'abilities'],
        ['not-a-package', false, 'invalid'],
        ['not-signed', false, 'signature'],
        ['old-shade', false, 'shade'],
        ['pads-left', false, 'modules']
      ])
      expect(listed.packages.find(item => item.name === 'pads-left')?.leftOut).toEqual({ reason: 'modules', detail: 'This package imports modules this SHADE doesn\'t share: left-pad' })
      // A restart would leave them out again: none is asked for.
      expect(listed.restartPending).toBe(false)

      // Another version installed since: what was left out at start no longer applies, and that one waits for a restart.
      const later = await listPluginPackages(ctx(), {}, { ...leftOut, 'dev-probe': { ...leftOut['dev-probe'], version: '0.0.1' } })
      expect(later.packages.find(item => item.name === 'dev-probe')).toMatchObject({ active: false, leftOut: null })
      expect(later.restartPending).toBe(true)
    } finally {
      for (const name of Object.keys(broken)) await test.db.delete(tables.pluginPackages).where(eq(tables.pluginPackages.name, name))
    }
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
