import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { pluginActor } from '../../../../kernel/actor.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { holdLock } from '../../../testing/locks.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { buildPluginPackage, signPluginPackage, type PluginPackage } from '../../../../plugin-sdk/tools/package.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { loadDevPlugins } from '../../../../kernel/plugins/dev.ts'
import { importedModules, inspectPluginPackage, installPluginPackage, latestRestartRequest, listPluginPackages, pluginPackageFile, pluginPackagesAdmin, pluginPackagesForStart, pluginPackagesSite, removePluginPackage, requestRestart, hasUnlistedCapabilities, unlistedAdminPlaces, unlistedCapabilities, type LoadedPluginPackage } from '../../../../features/plugin-manager/server/packages.ts'
import { generatePluginKeys } from '../../../../features/plugin-manager/server/signatures.ts'
import type { InstallPluginPackageConsent, PackageConsentInput } from '../../../../features/plugin-manager/shared/capabilities.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/** The admin's consent to trust a package, with what its consent screen listed. */
const trusting = (accepted?: PackageConsentInput): InstallPluginPackageConsent => ({ acceptTrusted: true, ...(accepted ? { accepted } : {}) })

const probe = fileURLToPath(new URL('../../../testing/fixtures/plugins/dev-probe', import.meta.url))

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

describe('a package’s list of what it can do, against its manifest (decision 0008)', () => {
  it('finds what the manifest can do that the signed list leaves out, so the API refuses to load it', async () => {
    const dir = fileURLToPath(new URL('../../../testing/fixtures/plugins/user-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    const pkg = await buildPluginPackage(dir)
    expect(unlistedCapabilities(dev!.plugin, pkg)).toEqual({ capabilities: {}, uses: [] })
    // A declaration that hides the user routes and the users' table, as a hand-made package could.
    const users = pkg.capabilities!.users!
    const hiding = { ...pkg, capabilities: { ...pkg.capabilities, users: { ...users, lines: users.lines.filter(line => line === 'route GET /notes' || (!line.startsWith('route ') && !line.startsWith('table '))) } } }
    expect(unlistedCapabilities(dev!.plugin, hiding).capabilities).toEqual({
      users: { need: 'required', params: {}, lines: ['route DELETE /notes/:id', 'route GET /members/ping (ping)', 'route GET /tasks (tasks.read)', 'route POST /notes', 'route POST /roles (tasks.manage)', 'table user_probe_notes'] }
    })
    expect(hasUnlistedCapabilities(unlistedCapabilities(dev!.plugin, hiding))).toBe(true)
    // A declaration that hides an ability of a role, what a role can give, or a shared role (decision 0011).
    expect(users.lines).toEqual(expect.arrayContaining(['role keeper can give helper', 'role keeper per places', 'role keeper: tasks.manage', 'role keeper: tasks.read', 'role helper: tasks.read', 'role member: ping', 'shared role helper']))
    const quiet = { ...pkg, capabilities: { ...pkg.capabilities, users: { ...users, lines: users.lines.filter(line => !['role keeper can give helper', 'role keeper: tasks.manage', 'shared role helper'].includes(line)) } } }
    expect(unlistedCapabilities(dev!.plugin, quiet).capabilities).toEqual({ users: { need: 'required', params: {}, lines: ['role keeper can give helper', 'role keeper: tasks.manage', 'shared role helper'] } })
    // Leaving a whole capability out: the API leaves the package out too.
    const { personalData: _personal, ...lessCapabilities } = pkg.capabilities!
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, capabilities: lessCapabilities }).capabilities).toEqual({ personalData: { need: 'required', params: {}, lines: ['notes'] } })
    // An empty declaration: it may do none of it.
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, capabilities: {} }).capabilities).toEqual(pkg.capabilities)
    // Declaring more than the manifest does is no problem: the admin consented to more.
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, capabilities: { ...pkg.capabilities, schedule: { need: 'required', params: {}, lines: ['sync'] } } })).toEqual({ capabilities: {}, uses: [] })
  }, 60_000)

  it('lists what the plugin’s own actor may do, and refuses code that does more than its signed list (decision 0008)', async () => {
    const dir = fileURLToPath(new URL('../../../testing/fixtures/plugins/content-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    const pkg = await buildPluginPackage(dir)
    expect(pkg.uses).toEqual(['collections.entry-probe-posts.create', 'collections.entry-probe-posts.read'])
    expect(pkg.capabilities).toEqual({
      http: { need: 'required', params: {}, lines: ['GET /mine (user)', 'GET /posts (public)', 'POST /posts (public)', 'POST /posts/:id/publish (public)'] },
      schedule: { need: 'required', params: {}, lines: ['write-post (every 3600 s)'] },
      users: { need: 'required', params: {}, lines: ['route GET /mine'] }
    })
    expect(hasUnlistedCapabilities(unlistedCapabilities(dev!.plugin, pkg))).toBe(false)
    // A signed list that leaves out a grant its manifest declares: the API leaves the package out.
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, uses: ['collections.entry-probe-posts.read'] })).toEqual({ capabilities: {}, uses: ['collections.entry-probe-posts.create'] })
  }, 60_000)

  it('lists receiving form submissions, and refuses code that receives them when its signed list does not say so (decision 0010)', async () => {
    const dir = fileURLToPath(new URL('../../../testing/fixtures/plugins/lead-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    const pkg = await buildPluginPackage(dir)
    // `shade-plugin build` writes it into the declaration the signature covers.
    expect(pkg.capabilities).toEqual({
      email: { need: 'optional', params: {}, lines: [] },
      forms: { need: 'required', params: {}, lines: ['onSubmission'] },
      webhooks: { need: 'required', params: { events: { 'lead.received': 'A lead came in through a form' } }, lines: ['event lead.received'] }
    })
    expect(hasUnlistedCapabilities(unlistedCapabilities(dev!.plugin, pkg))).toBe(false)
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, capabilities: { email: pkg.capabilities!.email! } }).capabilities).toEqual({ forms: { need: 'required', params: {}, lines: ['onSubmission'] } })
  }, 60_000)

  it('lists where it shows in the admin, and finds the places its signed list leaves out (decision 0009)', async () => {
    const dir = fileURLToPath(new URL('../../../testing/fixtures/plugins/slot-probe', import.meta.url))
    const [dev] = await loadDevPlugins([dir])
    const pkg = await buildPluginPackage(dir)
    expect(pkg.adminPlaces).toEqual({ widgets: ['admins', 'broken', 'everyone'], panels: ['forms'], settings: ['broken', 'general'] })
    expect(unlistedAdminPlaces(dev!.plugin, pkg)).toEqual({})
    expect(unlistedAdminPlaces(dev!.plugin, { ...pkg, adminPlaces: { widgets: ['everyone'] } })).toEqual({ widgets: ['admins', 'broken'], panels: ['forms'], settings: ['broken', 'general'] })
    expect(unlistedAdminPlaces(dev!.plugin, { ...pkg, adminPlaces: {} })).toEqual(pkg.adminPlaces)
  }, 60_000)
})

describe('a loaded package’s admin screens and site part (roadmap 15.3)', () => {
  let loaded: LoadedPluginPackage[]
  const as = (role: 'admin' | 'editor' | 'plugin' | null): ServiceContext => ({
    db: undefined as never,
    log,
    trace,
    actor: role === 'plugin' ? pluginActor('dev-probe') : role ? { id: 'u1', role, name: 'Ann' } : null,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  beforeAll(async () => {
    const dir = fileURLToPath(new URL('../../../testing/fixtures/plugins/package-probe', import.meta.url))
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
      labels: { nl: expect.objectContaining({ 'Probe': 'Proef', 'Probe items': 'Proefitems' }) },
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
    expect(Object.keys(site!.files).sort()).toEqual(['shared/actions.ts', 'shared/collections.ts', 'site/Head.astro', 'site/index.ts'])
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
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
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

    const http = { need: 'required' as const, params: {}, lines: ['GET /hello (public)'] }
    expect(await inspectPluginPackage(ctx(), signed())).toEqual({
      name: 'dev-probe',
      version: '0.0.1',
      description: 'Loaded from a folder',
      shade: '*',
      signedBy: 'rg-digital',
      replaces: null,
      previousVersion: null,
      // What the consent screen lists (decision 0008), generated from its capabilities: a new install asks for all of it.
      capabilities: { http },
      consent: {
        plugin: 'dev-probe',
        version: '0.0.1',
        trust: 'trusted',
        capabilities: [{ name: 'http', need: 'required', lines: ['GET /hello (public)'], newLines: ['GET /hello (public)'], words: [], data: null, asksAgain: true, more: ['new'], refusal: null, skipped: null, on: false }],
        refused: [],
        asksForMore: true
      },
      uses: [],
      newUses: [],
      asksForMore: true,
      // Where it shows in the admin besides its pages (decision 0009): nowhere.
      adminPlaces: {},
      newAdminPlaces: {},
      // It builds on no other plugin (decision 0009).
      requires: [],
      sharedUses: []
    })
    // A capability this SHADE doesn't know could not be shown: refused, even when signed (decision 0008: strict).
    await expect(inspectPluginPackage(ctx(), signed({ capabilities: { http, mindReading: { need: 'required', params: {}, lines: [] } } as never }))).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('installs only with consent to what it can do, and asks again when an update can do more (decision 0008)', async () => {
    // Without the admin agreeing to its public route, nothing is installed.
    // Trusting it is agreed in the call, whoever calls (review API 4).
    await expect(installPluginPackage(ctx(), signed(), { accepted: { capabilities: { http: { on: true } } } } as never)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'acceptTrusted', message: 'Agree to trust this plugin' }] })
    await expect(installPluginPackage(ctx(), signed(), trusting())).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'accepted', message: 'Not agreed to: http (new)' }] })
    await expect(installPluginPackage(ctx(), signed(), trusting({ capabilities: { users: { on: true } } }))).rejects.toMatchObject({ code: 'VALIDATION' })
    // A required capability cannot be left off.
    await expect(installPluginPackage(ctx(), signed(), trusting({ capabilities: { http: { on: false } } }))).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await test.db.$count(tables.pluginPackages)).toBe(0)
  })

  it('waits with a removal for an install in flight, so the install never asks consent against a version removed meanwhile (the concurrency pass)', async () => {
    await installPluginPackage(ctx(), signed(), trusting({ capabilities: { http: { on: true } } }))
    // An install holds the packages' lock: it read what was agreed to for the installed version.
    const lock = await holdLock(test.db, 'plugin-packages')
    let removed = false
    const removing = removePluginPackage(ctx(), 'dev-probe').then(() => {
      removed = true
    })
    await lock.waiting(1)
    expect(removed).toBe(false)
    await lock.release()
    await removing
    expect(await listPluginPackages(ctx(), {})).toMatchObject({ packages: [] })
  })

  it('takes effect after a restart: listed as waiting until this process runs that version', async () => {
    await installPluginPackage(ctx(), signed(), trusting({ capabilities: { http: { on: true } } }))
    expect(await listPluginPackages(ctx(), {})).toMatchObject({ restartPending: true, packages: [{ name: 'dev-probe', version: '0.0.1', signedBy: 'rg-digital', active: false }] })
    expect(await listPluginPackages(ctx(), { 'dev-probe': '0.0.1' })).toMatchObject({ restartPending: false, packages: [{ active: true }] })
    // What was agreed to is the plugin's capabilities' state (decision 0008).
    expect(await test.db.select({ capability: tables.pluginCapabilities.capability, state: tables.pluginCapabilities.state }).from(tables.pluginCapabilities)).toEqual([{ capability: 'http', state: 'active' }])

    // The same capabilities as the installed version: nothing new to agree to.
    const update = signed({ version: '0.0.2' })
    expect(await inspectPluginPackage(ctx(), update)).toMatchObject({ newUses: [], asksForMore: false, consent: { asksForMore: false } })
    expect(await installPluginPackage(ctx(), update, trusting())).toMatchObject({ replaces: 'installed', previousVersion: '0.0.1' })
    expect(await listPluginPackages(ctx(), { 'dev-probe': '0.0.1' })).toMatchObject({ restartPending: true, packages: [{ version: '0.0.2', active: false }] })

    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.map(entry => entry.summary)).toEqual(expect.arrayContaining([
      'Installed the dev-probe package 0.0.1 (trusted, signed by rg-digital)',
      'Updated the dev-probe package from 0.0.1 to 0.0.2 (trusted, signed by rg-digital)'
    ]))
    expect(audit.find(entry => entry.summary.startsWith('Installed'))?.meta).toMatchObject({ capabilities: [{ name: 'http', need: 'required', on: true, lines: ['GET /hello (public)'] }] })

    // An update that can do more: what is new is marked, and installing needs consent to it.
    const more = signed({ version: '0.0.3', capabilities: {
      http: { need: 'required', params: {}, lines: ['GET /hello (public)', 'GET /mine (user)'] },
      users: { need: 'required', params: {}, lines: ['route GET /mine'] },
      personalData: { need: 'required', params: {}, lines: ['wishes'] }
    } })
    const asked = await inspectPluginPackage(ctx(), more)
    expect(asked).toMatchObject({ previousVersion: '0.0.2', asksForMore: true })
    expect(asked.consent.capabilities.map(item => [item.name, item.asksAgain, item.newLines])).toEqual([['http', true, ['GET /mine (user)']], ['users', true, ['route GET /mine']], ['personalData', true, ['wishes']]])
    await expect(installPluginPackage(ctx(), more, trusting())).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: http (GET /mine (user)); users (new); personalData (new)' }] })
    // The consent for the version before does not cover it.
    await expect(installPluginPackage(ctx(), more, trusting({ capabilities: { http: { on: true } } }))).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await listPluginPackages(ctx(), {})).packages[0]?.version).toBe('0.0.2')
    expect(await installPluginPackage(ctx(), more, trusting({ capabilities: { http: { on: true }, users: { on: true }, personalData: { on: true } } }))).toMatchObject({ version: '0.0.3' })
    // Back to a version that can do less: nothing to agree to, and what it no longer declares is forgotten.
    expect(await installPluginPackage(ctx(), update, trusting())).toMatchObject({ version: '0.0.2', asksForMore: false })
    expect((await test.db.select({ capability: tables.pluginCapabilities.capability }).from(tables.pluginCapabilities)).map(row => row.capability)).toEqual(['http'])
  })

  it('asks again when an update’s own actor may do more (decision 0008)', async () => {
    const grants = signed({ version: '0.0.4', uses: ['collections.posts.read', 'media.read'] })
    expect(await inspectPluginPackage(ctx(), grants)).toMatchObject({ asksForMore: true, newUses: ['collections.posts.read', 'media.read'] })
    await expect(installPluginPackage(ctx(), grants, trusting())).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: uses collections.posts.read, media.read' }] })
    expect(await installPluginPackage(ctx(), grants, trusting({ uses: ['collections.posts.read', 'media.read'] }))).toMatchObject({ version: '0.0.4' })
    // One more grant: only it is new, and only it needs agreeing to again.
    const publish = signed({ version: '0.0.5', uses: ['collections.posts.publish', 'collections.posts.read', 'media.read'] })
    expect(await inspectPluginPackage(ctx(), publish)).toMatchObject({ newUses: ['collections.posts.publish'] })
    await expect(installPluginPackage(ctx(), publish, trusting({ uses: ['collections.posts.read', 'media.read'] }))).rejects.toMatchObject({ code: 'VALIDATION' })
    // Back to the version the next tests expect.
    expect(await installPluginPackage(ctx(), signed({ version: '0.0.2' }), trusting())).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('asks again when an update adds a user role, an ability of one, or widens what a role can give (decision 0011)', async () => {
    const http = { need: 'required' as const, params: {}, lines: ['GET /hello (public)'] }
    const users = (lines: string[]) => ({ need: 'required' as const, params: {}, lines })
    const staff = ['role staff', 'role staff per locations', 'role staff: bookings.read']
    const groups = signed({ version: '0.0.9', capabilities: { http, users: users(staff) } })
    expect((await inspectPluginPackage(ctx(), groups)).consent.capabilities.find(item => item.name === 'users')).toMatchObject({ asksAgain: true, newLines: staff })
    await expect(installPluginPackage(ctx(), groups, trusting({ capabilities: { http: { on: true } } }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: users (new)' }] })
    expect(await installPluginPackage(ctx(), groups, trusting({ capabilities: { http: { on: true }, users: { on: true } } }))).toMatchObject({ version: '0.0.9' })
    // A new ability of the role, then a manager who can give staff: only that is new, and needs agreeing to again.
    const ability = signed({ version: '0.0.10', capabilities: { http, users: users([...staff, 'role staff: bookings.cancel']) } })
    expect((await inspectPluginPackage(ctx(), ability)).consent.capabilities.find(item => item.name === 'users')).toMatchObject({ asksAgain: true, newLines: ['role staff: bookings.cancel'] })
    await expect(installPluginPackage(ctx(), ability, trusting({ capabilities: { http: { on: true } } }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: users (role staff: bookings.cancel)' }] })
    const assigns = signed({ version: '0.0.11', capabilities: { http, users: users([...staff, 'role manager', 'role manager can give staff', 'shared role staff']) } })
    expect((await inspectPluginPackage(ctx(), assigns)).consent.capabilities.find(item => item.name === 'users')).toMatchObject({ newLines: ['role manager', 'role manager can give staff', 'shared role staff'] })
    await expect(installPluginPackage(ctx(), assigns, trusting({ capabilities: { http: { on: true } } }))).rejects.toMatchObject({ code: 'VALIDATION' })
    // An update with fewer: nothing to agree to. Back to the version the next tests expect.
    expect(await installPluginPackage(ctx(), signed({ version: '0.0.2' }), trusting())).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('lists where an update shows in the admin for information, and asks nothing again for it (decision 0009)', async () => {
    const places = signed({ version: '0.0.7', adminPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] } })
    expect(await inspectPluginPackage(ctx(), places)).toMatchObject({
      previousVersion: '0.0.2',
      adminPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] },
      newAdminPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] },
      newUses: [],
      asksForMore: false
    })
    // Run with the editor's own rights, they reach no new data: nothing more to agree to.
    expect(await installPluginPackage(ctx(), places, trusting())).toMatchObject({ version: '0.0.7' })
    expect(await inspectPluginPackage(ctx(), signed({ version: '0.0.8', adminPlaces: { widgets: ['to-ship', 'today'], panels: ['forms'], settings: ['general'] } }))).toMatchObject({ newAdminPlaces: { widgets: ['today'] } })
    // The adminPlaces entry of the declaration is for information too: new places ask nothing (decision 0008).
    const declared = signed({ version: '0.0.8', capabilities: { ...pkg.capabilities, adminPlaces: { need: 'required', params: {}, lines: ['widgets to-ship', 'widgets today'] } } })
    expect(await inspectPluginPackage(ctx(), declared)).toMatchObject({ asksForMore: false })
    // A list of a kind this SHADE doesn't know could not be shown: refused.
    await expect(inspectPluginPackage(ctx(), signed({ adminPlaces: { toolbar: ['x'] } as never }))).rejects.toMatchObject({ code: 'VALIDATION' })
    // Back to the version the next tests expect.
    expect(await installPluginPackage(ctx(), signed({ version: '0.0.2' }), trusting())).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('lists receiving form submissions on the consent, and asks again when an update starts to (decision 0010)', async () => {
    const leads = signed({ version: '0.0.6', capabilities: { ...pkg.capabilities, forms: { need: 'required', params: {}, lines: ['onSubmission'] } } })
    const summary = await inspectPluginPackage(ctx(), leads)
    expect(summary).toMatchObject({
      capabilities: { http: { lines: ['GET /hello (public)'] }, forms: { lines: ['onSubmission'] } },
      previousVersion: '0.0.2',
      asksForMore: true
    })
    expect(summary.consent.capabilities.filter(item => item.asksAgain).map(item => item.name)).toEqual(['forms'])
    await expect(installPluginPackage(ctx(), leads, trusting({ capabilities: { http: { on: true } } }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: forms (new)' }] })
    expect(await installPluginPackage(ctx(), leads, trusting({ capabilities: { http: { on: true }, forms: { on: true } } }))).toMatchObject({ version: '0.0.6' })
    // Back to the version the next tests expect.
    expect(await installPluginPackage(ctx(), signed({ version: '0.0.2' }), trusting())).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0009)', async () => {
    // Packages that declare only what these checks look at: the collections they share and their own actor's uses.
    const declaring = (changes: Partial<PluginPackage>, shared: string[] = []) =>
      signed({ capabilities: shared.length ? { sharedCollections: { need: 'required', params: {}, lines: shared } } : {}, uses: [], ...changes })
    const shelf = (version: string, shared: string[]) => declaring({ name: 'shelf', version }, shared)
    const reader = (version: string, uses: string[], range = '^1.0.0') => declaring({ name: 'reader', version, requires: { shelf: range }, uses })

    // Before the plugin it builds on is installed: refused, naming both.
    await expect(inspectPluginPackage(ctx(), reader('0.1.0', ['collections.shelf-items.read']))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: 'reader requires shelf ^1.0.0: install shelf first' }] })

    // Sharing a collection is on the provider's consent, and asks again when an update shares more.
    expect(await inspectPluginPackage(ctx(), shelf('1.2.0', ['shelf-items']))).toMatchObject({ capabilities: { sharedCollections: { lines: ['shelf-items'] } }, asksForMore: true })
    await installPluginPackage(ctx(), shelf('1.2.0', ['shelf-items']), trusting({ capabilities: { sharedCollections: { on: true } } }))
    expect((await inspectPluginPackage(ctx(), shelf('1.3.0', ['shelf-items', 'shelf-notes']))).consent.capabilities).toMatchObject([{ name: 'sharedCollections', asksAgain: true, newLines: ['shelf-notes'] }])

    // The consent names the plugin it builds on, and which of its shared collections its own actor uses.
    expect(await inspectPluginPackage(ctx(), reader('0.1.0', ['collections.shelf-items.read', 'collections.posts.read']))).toMatchObject({
      requires: [{ name: 'shelf', range: '^1.0.0', installed: '1.2.0' }],
      sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['read'] }],
      newUses: ['collections.posts.read', 'collections.shelf-items.read']
    })
    // A collection the other plugin does not share, or a version it does not work with: refused, naming both.
    await expect(inspectPluginPackage(ctx(), reader('0.1.0', ['collections.shelf-notes.read']))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'uses', message: 'reader uses collections.shelf-notes.read, a collection of shelf that shelf does not share' }] })
    await expect(inspectPluginPackage(ctx(), reader('0.1.0', [], '^3.0.0'))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: 'reader requires shelf ^3.0.0, and shelf 1.2.0 is installed' }] })
    // A range that isn't within one major version of shelf: refused, even though shelf 1.2.0 lies in it.
    for (const range of ['*', '>=1.0.0', '>=1.0.0 <3.0.0', '^1.0.0 || ^2.0.0']) {
      await expect(inspectPluginPackage(ctx(), reader('0.1.0', [], range)), range).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: expect.stringContaining(`Plugin "reader" requires "shelf" "${range}": a plugin requires another with a range within one major version of it`) }] })
    }

    await installPluginPackage(ctx(), reader('0.1.0', ['collections.shelf-items.read']), trusting({ uses: ['collections.shelf-items.read'] }))
    // An update that starts using more of a shared collection asks again, like any new grant.
    const more = reader('0.2.0', ['collections.shelf-items.create', 'collections.shelf-items.read'])
    expect(await inspectPluginPackage(ctx(), more)).toMatchObject({ asksForMore: true, newUses: ['collections.shelf-items.create'], sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['create', 'read'] }] })
    await expect(installPluginPackage(ctx(), more, trusting({ uses: ['collections.shelf-items.read'] }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'accepted', message: 'Not agreed to: uses collections.shelf-items.create' }] })

    // An update of the plugin built on that the installed one does not work with: refused, naming the one that needs it.
    await expect(inspectPluginPackage(ctx(), shelf('2.0.0', ['shelf-items']))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'version', message: 'reader requires shelf ^1.0.0; this is 2.0.0' }] })
    // An update that stops sharing a collection an installed plugin uses (the API would leave that plugin out at start).
    await expect(inspectPluginPackage(ctx(), shelf('1.3.0', []))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'capabilities.sharedCollections', message: 'reader uses collections.shelf-items.read, which shelf 1.3.0 does not share' }] })
    // A collection of an installed plugin it does not require: refused, naming both.
    await expect(inspectPluginPackage(ctx(), declaring({ name: 'stranger', version: '0.1.0', uses: ['collections.shelf-items.read'] }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'uses', message: 'stranger uses collections.shelf-items.read, a collection of shelf, which stranger does not require' }] })

    // The audit records what it builds on and which shared collections it uses.
    const installs = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'plugins.install'))
    expect(installs.find(entry => entry.targetId === 'reader')?.meta).toMatchObject({ requires: { shelf: '^1.0.0' }, sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['read'] }] })

    // Whose collection it is comes from what the plugins share, not only from the slug: shelf may name one
    // shelf-extra-books, and a plugin requiring both shelf and shelf-extra uses it as shelf's.
    await installPluginPackage(ctx(), shelf('1.2.1', ['shelf-extra-books', 'shelf-items']), trusting({ capabilities: { sharedCollections: { on: true } } }))
    await installPluginPackage(ctx(), declaring({ name: 'shelf-extra', version: '1.0.0' }), trusting())
    expect(await inspectPluginPackage(ctx(), declaring({ name: 'both', version: '0.1.0', requires: { 'shelf': '^1.0.0', 'shelf-extra': '^1.0.0' }, uses: ['collections.shelf-extra-books.read'] }))).toMatchObject({
      sharedUses: [{ plugin: 'shelf', collection: 'shelf-extra-books', actions: ['read'] }]
    })

    // A plugin named constructor is no one's requirement unless named (a plain object's lookup would find Object).
    expect(await inspectPluginPackage(ctx(), declaring({ name: 'constructor', version: '0.1.0' }))).toMatchObject({ name: 'constructor', requires: [] })

    // Back to the packages the next tests expect.
    await removePluginPackage(ctx(), 'reader')
    await removePluginPackage(ctx(), 'shelf-extra')
    await removePluginPackage(ctx(), 'shelf')
  })

  it('refuses an update that closes a cycle of requirements, which the next start would leave out whole (decision 0009)', async () => {
    const declaring = (changes: Partial<PluginPackage>) => signed({ capabilities: {}, uses: [], ...changes })
    await installPluginPackage(ctx(), declaring({ name: 'loop-b', version: '1.0.0' }), trusting())
    await installPluginPackage(ctx(), declaring({ name: 'loop-a', version: '1.0.0', requires: { 'loop-b': '^1.0.0' } }), trusting())
    // loop-a is installed and 1.1.0 fits its range: only the cycle is wrong.
    await expect(inspectPluginPackage(ctx(), declaring({ name: 'loop-b', version: '1.1.0', requires: { 'loop-a': '^1.0.0' } }))).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [{ path: 'requires', message: expect.stringMatching(/^Plugins "loop-[ab]" → "loop-[ab]" → "loop-[ab]" would require each other in a cycle$/) }]
    })
    await removePluginPackage(ctx(), 'loop-a')
    await removePluginPackage(ctx(), 'loop-b')
  })

  it('refuses an update whose data migrations it must find done are not, so the version installed keeps running (decision 0049 point 9.2)', async () => {
    const declaring = (changes: Partial<PluginPackage>) => signed({ capabilities: {}, uses: [], ...changes })
    const contracting = declaring({ name: 'ledger', version: '2.0.0', contractAfter: { prices: 2 } })
    // A first install has no data of its own to wait for.
    expect(await inspectPluginPackage(ctx(), contracting)).toMatchObject({ name: 'ledger' })
    // Its schema migrations ran: from now on its marks count.
    await test.db.execute(sql.raw('create table drizzle.__drizzle_migrations_ledger (id serial primary key, hash text not null, created_at bigint)'))
    await test.db.execute(sql.raw(`insert into drizzle.__drizzle_migrations_ledger (hash, created_at) values ('a', 1700000000000)`))
    try {
      await installPluginPackage(ctx(), declaring({ name: 'ledger', version: '1.0.0' }), trusting())
      await test.db.insert(tables.dataTasks).values({ id: 'ledger:prices', version: 2, state: 'running' })
      await expect(installPluginPackage(ctx(), contracting, trusting())).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('its data migration prices must be done at version 2 or later first (version 2 is running)') })
      expect(await test.db.select({ version: tables.pluginPackages.version }).from(tables.pluginPackages).where(eq(tables.pluginPackages.name, 'ledger'))).toEqual([{ version: '1.0.0' }])
      await test.db.update(tables.dataTasks).set({ state: 'done', finishedAt: new Date() }).where(eq(tables.dataTasks.id, 'ledger:prices'))
      expect(await installPluginPackage(ctx(), contracting, trusting())).toMatchObject({ version: '2.0.0' })
    } finally {
      await test.db.delete(tables.pluginPackages).where(eq(tables.pluginPackages.name, 'ledger'))
      await test.db.delete(tables.dataTasks)
      await test.db.execute(sql.raw('drop table if exists drizzle.__drizzle_migrations_ledger'))
    }
  })

  it('refuses the name of an untrusted plugin installed since this process started (decision 0007)', async () => {
    // In untrusted_plugins, not yet in this process's catalog: a sandbox upload another container took.
    await test.db.insert(tables.untrustedPlugins).values({ name: 'dev-probe', version: '1.0.0', code: '', manifest: {} as never })
    try {
      await expect(inspectPluginPackage(ctx(), signed())).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'name', message: 'An untrusted dev-probe plugin is installed; remove it first' }] })
      await expect(installPluginPackage(ctx(), signed(), trusting())).rejects.toMatchObject({ code: 'VALIDATION' })
    } finally {
      await test.db.delete(tables.untrustedPlugins)
    }
  })

  it('loads at start only what still checks out against the trusted keys', async () => {
    expect((await pluginPackagesForStart(test.db, trustedPluginKeys)).packages.map(item => `${item.name}@${item.version}`)).toEqual(['dev-probe@0.0.2'])
    const later = await pluginPackagesForStart(test.db, [{ name: 'rg-digital', publicKey: other.publicKey }])
    expect(later.packages).toEqual([])
    expect(later.skipped).toEqual([{ name: 'dev-probe', version: '0.0.2', reason: 'signature', detail: 'Not signed by rg-digital as it is now' }])
  })

  it('works trust out from the package and the trusted keys, and refuses a package that claims it (decision 0007)', async () => {
    // At start, each package that still checks out with the trust `trustOf` worked out: the Plugins page's badge.
    expect((await pluginPackagesForStart(test.db, trustedPluginKeys)).trust).toEqual({ 'dev-probe': { level: 'trusted', by: 'signature', key: 'rg-digital' } })
    expect((await pluginPackagesForStart(test.db, [])).trust).toEqual({})
    // A package never says it is trusted: signed or not, one that tries is refused, naming the key.
    for (const key of ['trust', 'trusted', 'approval']) {
      const claim = { [key]: key === 'approval' ? { id: 'a1' } : true } as Partial<PluginPackage>
      await expect(inspectPluginPackage(ctx(), signed(claim))).rejects.toMatchObject({
        code: 'VALIDATION',
        issues: [{ path: key, message: `"${key}" is not allowed: SHADE decides whether a plugin is trusted, never the plugin` }]
      })
      await expect(inspectPluginPackage(ctx(), { ...pkg, ...claim })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(installPluginPackage(ctx(), signed(claim), trusting())).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    // And one stored with a claim is left out at start as not a package SHADE reads.
    await test.db.insert(tables.pluginPackages).values({ name: 'claims-trust', version: '0.0.1', package: signed({ name: 'claims-trust', trusted: true } as Partial<PluginPackage>) as unknown as Record<string, unknown>, signedBy: 'rg-digital' })
    try {
      const { packages, skipped, trust } = await pluginPackagesForStart(test.db, trustedPluginKeys)
      expect(packages.map(item => item.name)).toEqual(['dev-probe'])
      expect(skipped).toEqual([{ name: 'claims-trust', version: '0.0.1', reason: 'invalid', detail: '"trusted" is not allowed: SHADE decides whether a plugin is trusted, never the plugin' }])
      expect(Object.keys(trust)).toEqual(['dev-probe'])
    } finally {
      await test.db.delete(tables.pluginPackages).where(eq(tables.pluginPackages.name, 'claims-trust'))
    }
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
        { name: 'not-signed', version: '0.0.1', reason: 'signature', detail: 'Only server packages signed with a trusted key can be installed as trusted plugins' },
        { name: 'old-shade', version: '0.0.1', reason: 'shade', detail: expect.stringMatching(/^This package works with SHADE \^99\.0\.0; this is SHADE /) },
        { name: 'pads-left', version: '0.0.1', reason: 'modules', detail: 'This package imports modules this SHADE doesn\'t share: left-pad' }
      ])

      // The API passes them on as it left them out (the capabilities check is its own: apps/api/src/plugin-packages.ts).
      const leftOut = { ...Object.fromEntries(skipped.map(({ name, ...why }) => [name, why])), 'dev-probe': { version: '0.0.2', reason: 'capabilities' as const, detail: 'its plugin.mjs can do more' } }
      const listed = await listPluginPackages(ctx(), {}, leftOut)
      expect(listed.packages.map(item => [item.name, item.active, item.leftOut?.reason ?? null])).toEqual([
        ['dev-probe', false, 'capabilities'],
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
    // Its team roles go, and their members are deactivated, kept with their history (plugin roles).
    await test.db.insert(tables.customRoles).values({ key: 'dev-probe.clerk', name: 'Clerk', plugin: 'dev-probe' })
    const [carl] = await test.db.insert(tables.teamMembers).values({ email: 'carl@example.test', name: 'Carl', role: 'editor', customRole: 'dev-probe.clerk' }).returning()
    await removePluginPackage(ctx(), 'dev-probe')
    expect(await test.db.select({ enabled: tables.plugins.enabled, settings: tables.plugins.settings }).from(tables.plugins).where(eq(tables.plugins.name, 'dev-probe')))
      .toEqual([{ enabled: false, settings: { kept: true } }])
    expect(await test.db.select().from(tables.customRoles).where(eq(tables.customRoles.plugin, 'dev-probe'))).toEqual([])
    expect(await test.db.select({ active: tables.teamMembers.active, customRole: tables.teamMembers.customRole }).from(tables.teamMembers).where(eq(tables.teamMembers.id, carl!.id)))
      .toEqual([{ active: false, customRole: null }])
    expect((await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'plugins.remove'))).map(entry => entry.meta)).toContainEqual({ version: '0.0.2', roles: 1, deactivated: 1 })
    await expect(removePluginPackage(ctx(), 'dev-probe')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await listPluginPackages(ctx(), { 'dev-probe': '0.0.2' })).toEqual({ packages: [], restartPending: true })

    expect(await latestRestartRequest(test.db)).toBeNull()
    await expect(requestRestart(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const { requestedAt } = await requestRestart(ctx())
    expect((await latestRestartRequest(test.db))?.toISOString()).toBe(requestedAt)
  })
})
