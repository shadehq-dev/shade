import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asModule, openStep, type ServiceContext } from '../../../../../kernel/context.ts'
import { hasCapability } from '../../../../../modules/packages/packages/server/capabilities.ts'
import { moduleActor } from '../../../../../kernel/actor.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { holdLock } from '../../../../testing/locks.ts'
import { buildModulePackage, signModulePackage, type ModulePackage } from '../../../../../module-sdk/tools/package.ts'
import { contentsByHash, hashContent, storeFiles } from '../../../../../modules/packages/packages/server/file-store.ts'
import { loadDevModules } from '../../../../../kernel/modules/dev.ts'
import { importedModules, inspectModulePackage, installModulePackage, latestRestartRequest, modulePackageFile, modulePackagesDash, modulePackagesForStart, modulePackagesSite, removeModulePackage, requestRestart, hasUnlistedCapabilities, unlistedDashPlaces, unlistedCapabilities, type LoadedModulePackage } from '../../../../../modules/packages/packages/server/packages.ts'
import { listModulePackages } from '../../../../../modules/packages/packages/server/package-versions.ts'
import { generateModuleKeys } from '../../../../../modules/packages/packages/server/signatures.ts'
import type { InstallModulePackageConsent, PackageConsentInput } from '../../../../../modules/packages/packages/shared/capabilities.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/** The admin's consent to trust a package, with what its consent screen listed. */
const trusting = (accepted?: PackageConsentInput): InstallModulePackageConsent => ({ acceptTrusted: true, ...(accepted ? { accepted } : {}) })

const probe = fileURLToPath(new URL('../../../../testing/fixtures/modules/dev-probe', import.meta.url))

describe('importedModules', () => {
  it('finds the bare modules a bundle imports, not its relative ones', () => {
    const code = 'import { a } from "@shadestack/module-sdk/server";\nimport "zod";\nexport { b } from \'drizzle-orm\';\nconst c = await import("left-pad");\nimport d from "./local.mjs"'
    expect(importedModules(code)).toEqual(['@shadestack/module-sdk/server', 'drizzle-orm', 'left-pad', 'zod'])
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
    const dir = fileURLToPath(new URL('../../../../testing/fixtures/modules/account-probe', import.meta.url))
    const [dev] = await loadDevModules([dir])
    const { manifest: pkg } = await buildModulePackage(dir)
    expect(unlistedCapabilities(dev!.plugin, pkg)).toEqual({ capabilities: {}, uses: [] })
    // A declaration that hides the user routes and the accounts' table, as a hand-made package could.
    const accounts = pkg.capabilities!.accounts!
    const hiding = { ...pkg, capabilities: { ...pkg.capabilities, accounts: { ...accounts, lines: accounts.lines.filter(line => line === 'route GET /notes' || (!line.startsWith('route ') && !line.startsWith('table '))) } } }
    expect(unlistedCapabilities(dev!.plugin, hiding).capabilities).toEqual({
      accounts: { need: 'required', params: {}, lines: ['route DELETE /notes/:id', 'route GET /members/ping (ping)', 'route GET /tasks (tasks.read)', 'route POST /notes', 'route POST /roles (tasks.manage)', 'table account_probe_notes', 'table account_probe_profiles'] }
    })
    expect(hasUnlistedCapabilities(unlistedCapabilities(dev!.plugin, hiding))).toBe(true)
    // A declaration that hides an ability of a role, what a role can give, or a shared role (decision 0009).
    expect(accounts.lines).toEqual(expect.arrayContaining(['role keeper can give helper', 'role keeper per places', 'role keeper: tasks.manage', 'role keeper: tasks.read', 'role helper: tasks.read', 'role member: ping', 'shared role helper']))
    const quiet = { ...pkg, capabilities: { ...pkg.capabilities, accounts: { ...accounts, lines: accounts.lines.filter(line => !['role keeper can give helper', 'role keeper: tasks.manage', 'shared role helper'].includes(line)) } } }
    expect(unlistedCapabilities(dev!.plugin, quiet).capabilities).toEqual({ accounts: { need: 'required', params: {}, lines: ['role keeper can give helper', 'role keeper: tasks.manage', 'shared role helper'] } })
    // Leaving a whole capability out: the API leaves the package out too.
    const { personalData: _personal, ...lessCapabilities } = pkg.capabilities!
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, capabilities: lessCapabilities }).capabilities).toEqual({ personalData: { need: 'required', params: {}, lines: ['notes'] } })
    // An empty declaration: it may do none of it.
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, capabilities: {} }).capabilities).toEqual(pkg.capabilities)
    // Declaring more than the manifest does is no problem: the admin consented to more.
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, capabilities: { ...pkg.capabilities, schedule: { need: 'required', params: {}, lines: ['sync'] } } })).toEqual({ capabilities: {}, uses: [] })
  }, 60_000)

  it('lists what the module’s own actor may do, and refuses code that does more than its signed list (decision 0011)', async () => {
    const dir = fileURLToPath(new URL('../../../../testing/fixtures/modules/content-probe', import.meta.url))
    const [dev] = await loadDevModules([dir])
    const { manifest: pkg } = await buildModulePackage(dir)
    expect(pkg.uses).toEqual(['collections.entry-probe-posts.create', 'collections.entry-probe-posts.read'])
    expect(pkg.capabilities).toEqual({
      http: { need: 'required', params: {}, lines: ['GET /mine (account)', 'GET /posts (public)', 'POST /posts (public)', 'POST /posts/:id/publish (public)'] },
      schedule: { need: 'required', params: {}, lines: ['write-post (every 3600 s)'] },
      accounts: { need: 'required', params: {}, lines: ['route GET /mine'] }
    })
    expect(hasUnlistedCapabilities(unlistedCapabilities(dev!.plugin, pkg))).toBe(false)
    // A signed list that leaves out a grant its manifest declares: the API leaves the package out.
    expect(unlistedCapabilities(dev!.plugin, { ...pkg, uses: ['collections.entry-probe-posts.read'] })).toEqual({ capabilities: {}, uses: ['collections.entry-probe-posts.create'] })
  }, 60_000)

  it('lists where it shows in the admin, and finds the places its signed list leaves out (decision 0012)', async () => {
    const dir = fileURLToPath(new URL('../../../../testing/fixtures/modules/slot-probe', import.meta.url))
    const [dev] = await loadDevModules([dir])
    const { manifest: pkg } = await buildModulePackage(dir)
    expect(pkg.dashPlaces).toEqual({ widgets: ['admins', 'broken', 'everyone'], panels: ['slot-probe-notes'], settings: ['broken', 'general'] })
    expect(unlistedDashPlaces(dev!.plugin, pkg)).toEqual({})
    expect(unlistedDashPlaces(dev!.plugin, { ...pkg, dashPlaces: { widgets: ['everyone'] } })).toEqual({ widgets: ['admins', 'broken'], panels: ['slot-probe-notes'], settings: ['broken', 'general'] })
    expect(unlistedDashPlaces(dev!.plugin, { ...pkg, dashPlaces: {} })).toEqual(pkg.dashPlaces)
  }, 60_000)
})

describe('a loaded package’s admin screens and site part (roadmap 15.3)', () => {
  let loaded: LoadedModulePackage[]
  const as = (role: 'admin' | 'editor' | 'package' | null): ServiceContext => testContext(undefined as never, {
    actor: role === 'package' ? moduleActor('dev-probe') : role ? { id: 'u1', role, name: 'Ann' } : null
  })

  beforeAll(async () => {
    const dir = fileURLToPath(new URL('../../../../testing/fixtures/modules/package-probe', import.meta.url))
    const [dev] = await loadDevModules([dir])
    const { manifest, files } = await buildModulePackage(dir)
    loaded = [{ plugin: dev!.plugin, pkg: manifest, files: Object.fromEntries(files), dir }]
  }, 60_000)

  it('tells the admin its pages, sidebar, actions, texts and stylesheet, with the URLs of its compiled files', () => {
    expect(() => modulePackagesDash(as(null), loaded)).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
    expect(() => modulePackagesDash(as('package'), loaded)).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(modulePackagesDash(as('editor'), loaded)).toEqual([{
      name: 'dev-probe',
      version: '0.0.1',
      pages: [{ path: '/modules/dev-probe/probe', name: 'dev-probe', module: '/api/packages/server/dev-probe/0.0.1/dash-dist/dash/ProbePage.mjs' }],
      sidebar: [{ label: 'devProbe.sidebar', icon: 'i-lucide-flask-conical', to: '/modules/dev-probe/probe', requires: 'dev-probe.read' }],
      // Its places on the dashboard, in the entry editor and on Settings (decision 0012): none.
      sidebarGroup: null,
      widgets: [],
      panels: [],
      contactPanels: [],
      organisationPanels: [],
      listActions: [],
      entryActions: [],
      inbox: [],
      search: [],
      entryChips: [],
      entryColumns: [],
      settings: [],
      permissions: { actions: { 'dev-probe.read': [] }, grants: {} },
      collections: [expect.objectContaining({ slug: 'dev-probe-items', labels: { singular: 'Probe item', plural: 'Probe items' } })],
      messages: { en: { devProbe: expect.objectContaining({ title: 'Probe page' }) }, nl: { devProbe: expect.objectContaining({ title: 'Proefpagina' }) } },
      labels: { nl: expect.objectContaining({ 'Probe': 'Proef', 'Probe items': 'Proefitems' }) },
      errors: {},
      style: '/api/packages/server/dev-probe/0.0.1/dash-dist/style.css'
    }])
  })

  it('serves only the compiled admin files of the version this process runs', () => {
    expect(modulePackageFile(as('editor'), loaded, 'dev-probe', '0.0.1', 'dash-dist/dash/ProbePage.mjs')).toMatchObject({ type: 'text/javascript; charset=utf-8', contents: expect.stringContaining('__shadeDash') })
    expect(modulePackageFile(as('editor'), loaded, 'dev-probe', '0.0.1', 'dash-dist/style.css').type).toBe('text/css; charset=utf-8')
    for (const [version, path] of [['0.0.2', 'dash-dist/style.css'], ['0.0.1', 'module.mjs'], ['0.0.1', 'dash-dist/missing.mjs']] as const) {
      expect(() => modulePackageFile(as('admin'), loaded, 'dev-probe', version, path)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }))
    }
    expect(() => modulePackageFile(as(null), loaded, 'dev-probe', '0.0.1', 'dash-dist/style.css')).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
    // A module acting as itself is nobody signed in (decision 0011).
    expect(() => modulePackageFile(as('package'), loaded, 'dev-probe', '0.0.1', 'dash-dist/style.css')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
  })

  it('gives the site build its site and shared sources, not its server code', () => {
    const [site] = modulePackagesSite(as('editor'), loaded)
    expect(site).toMatchObject({ name: 'dev-probe', version: '0.0.1' })
    expect(Object.keys(site!.files).sort()).toEqual(['shared/actions.ts', 'shared/collections.ts', 'site/Head.astro', 'site/index.ts'])
    expect(() => modulePackagesSite(as(null), loaded)).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  })
})

describe('module packages with full access (decision 0011)', () => {
  let test: TestDatabase
  let manifest: ModulePackage
  let files: Map<string, Buffer>
  const keys = generateModuleKeys()
  const other = generateModuleKeys()
  const trustedModuleKeys = [{ name: 'rg-digital', publicKey: keys.publicKey }]

  const ctx = (role: 'admin' | 'editor' = 'admin', trusted = trustedModuleKeys): ServiceContext => testContext(test.db, {
    actor: testActor(role),
    trustedModuleKeys: trusted
  })
  const signed = (changes: Partial<ModulePackage> = {}) => signModulePackage({ ...manifest, ...changes }, keys.privateKeyPem, 'rg-digital')
  /**
   * A signed variant whose files changed too: `texts` replaces file contents and the manifest's refs are rebuilt to
   * match, so the package still resolves from storage at start.
   */
  const variant = (changes: Partial<ModulePackage>, texts: Record<string, string>) => {
    const contents = new Map(files)
    for (const [path, text] of Object.entries(texts)) contents.set(path, Buffer.from(text, 'utf8'))
    const refs = [...contents.entries()].map(([path, content]) => ({ path, hash: hashContent(content), size: content.length }))
    return { manifest: signed({ ...changes, files: refs }), files: contents }
  }

  beforeAll(async () => {
    test = await createTestDatabase()
    const built = await buildModulePackage(probe)
    manifest = built.manifest
    files = built.files
  }, 60_000)
  afterAll(async () => {
    await test.drop()
  })

  it('installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares', async () => {
    await expect(inspectModulePackage(ctx(), manifest, files)).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/signed with a trusted key/) })
    await expect(inspectModulePackage(ctx(), signModulePackage(manifest, other.privateKeyPem, 'someone'), files)).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/"someone", a key this instance does not trust/) })
    await expect(inspectModulePackage(ctx(), signed({ shade: '<0.1.0-next.0' }), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'shade', message: expect.stringMatching(/works with SHADE <0\.1\.0-next\.0/) }] })
    // Made for a later SHADE: staged only as an update of an installed module (batch UP2, package-versions.test.ts).
    await expect(inspectModulePackage(ctx(), signed({ shade: '^99.0.0' }), files)).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/install it once SHADE runs a version it works with/) })
    const leftPad = variant({}, { 'module.mjs': `import pad from "left-pad";\n${files.get('module.mjs')!.toString('utf8')}` })
    await expect(inspectModulePackage(ctx(), leftPad.manifest, leftPad.files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: expect.stringMatching(/doesn't share: left-pad/) }] })
    const tampered = { ...signed(), description: 'Changed after signing' }
    await expect(inspectModulePackage(ctx(), tampered, files)).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/changed after it was signed/) })
    // A file path that unpacking could escape with is refused.
    await expect(inspectModulePackage(ctx(), { ...signed(), files: [{ path: '../x.mjs', hash: hashContent(Buffer.from('x')), size: 1 }] }, files)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(inspectModulePackage(ctx('editor'), signed(), files)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const http = { need: 'required' as const, params: {}, lines: ['GET /hello (public)'] }
    expect(await inspectModulePackage(ctx(), signed(), files)).toEqual({
      name: 'dev-probe',
      version: '0.0.1',
      description: 'Loaded from a folder',
      shade: '*',
      staged: false,
      signedBy: 'rg-digital',
      official: false,
      replaces: null,
      previousVersion: null,
      // What the consent screen lists (decision 0011), generated from its capabilities: a new install asks for all of it.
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
      // Where it shows in the admin besides its pages (decision 0012): nowhere.
      dashPlaces: {},
      newDashPlaces: {},
      // It builds on no other module (decision 0012).
      requires: [],
      sharedUses: [],
      // A new install: nothing changed since an installed version (batch UP1).
      changelog: []
    })
    // A capability this SHADE doesn't know could not be shown: refused, even when signed (decision 0011: strict).
    await expect(inspectModulePackage(ctx(), signed({ capabilities: { http, mindReading: { need: 'required', params: {}, lines: [] } } as never }), files)).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('installs only with consent to what it can do, and asks again when an update can do more (decision 0011)', async () => {
    // Without the admin agreeing to its public route, nothing is installed.
    // Trusting it is agreed in the call, whoever calls (review API 4).
    await expect(installModulePackage(ctx(), signed(), { accepted: { capabilities: { http: { on: true } } } } as never, files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'acceptTrusted', message: 'Agree to trust this module' }] })
    await expect(installModulePackage(ctx(), signed(), trusting(), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'accepted', message: 'Not agreed to: http (new)' }] })
    await expect(installModulePackage(ctx(), signed(), trusting({ capabilities: { accounts: { on: true } } }), files)).rejects.toMatchObject({ code: 'VALIDATION' })
    // A required capability cannot be left off.
    await expect(installModulePackage(ctx(), signed(), trusting({ capabilities: { http: { on: false } } }), files)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await test.owner.$count(tables.modulePackages)).toBe(0)
  })

  it('waits with a removal for an install in flight, so the install never asks consent against a version removed meanwhile (the concurrency pass)', async () => {
    await installModulePackage(ctx(), signed(), trusting({ capabilities: { http: { on: true } } }), files)
    // An install holds the packages' lock: it read what was agreed to for the installed version.
    const lock = await holdLock(test.db, 'module-packages')
    let removed = false
    const removing = removeModulePackage(ctx(), 'dev-probe').then(() => {
      removed = true
    })
    await lock.waiting(1)
    expect(removed).toBe(false)
    await lock.release()
    await removing
    expect(await listModulePackages(ctx(), {})).toMatchObject({ packages: [] })
  })

  it('takes effect after a restart: listed as waiting until this process runs that version', async () => {
    await installModulePackage(ctx(), signed(), trusting({ capabilities: { http: { on: true } } }), files)
    expect(await listModulePackages(ctx(), {})).toMatchObject({ restartPending: true, packages: [{ name: 'dev-probe', version: '0.0.1', signedBy: 'rg-digital', active: false }] })
    expect(await listModulePackages(ctx(), { 'dev-probe': '0.0.1' })).toMatchObject({ restartPending: false, packages: [{ active: true }] })
    // What was agreed to is the module's capabilities' state (decision 0011).
    expect(await test.owner.select({ capability: tables.moduleCapabilities.capability, state: tables.moduleCapabilities.state }).from(tables.moduleCapabilities)).toEqual([{ capability: 'http', state: 'active' }])

    // The same capabilities as the installed version: nothing new to agree to.
    const update = signed({ version: '0.0.2' })
    expect(await inspectModulePackage(ctx(), update, files)).toMatchObject({ newUses: [], asksForMore: false, consent: { asksForMore: false } })
    expect(await installModulePackage(ctx(), update, trusting(), files)).toMatchObject({ replaces: 'installed', previousVersion: '0.0.1' })
    expect(await listModulePackages(ctx(), { 'dev-probe': '0.0.1' })).toMatchObject({ restartPending: true, packages: [{ version: '0.0.2', active: false }] })

    const audit = await test.owner.select().from(tables.auditLog)
    expect(audit.map(entry => entry.summary)).toEqual(expect.arrayContaining([
      'Installed the dev-probe package 0.0.1 (trusted, signed by rg-digital)',
      'Updated the dev-probe package from 0.0.1 to 0.0.2 (trusted, signed by rg-digital)'
    ]))
    expect(audit.find(entry => entry.summary.startsWith('Installed'))?.meta).toMatchObject({ capabilities: [{ name: 'http', need: 'required', on: true, lines: ['GET /hello (public)'] }] })

    // An update that can do more: what is new is marked, and installing needs consent to it.
    const more = signed({ version: '0.0.3', capabilities: {
      http: { need: 'required', params: {}, lines: ['GET /hello (public)', 'GET /mine (account)'] },
      accounts: { need: 'required', params: {}, lines: ['route GET /mine'] },
      personalData: { need: 'required', params: {}, lines: ['wishes'] }
    } })
    const asked = await inspectModulePackage(ctx(), more, files)
    expect(asked).toMatchObject({ previousVersion: '0.0.2', asksForMore: true })
    expect(asked.consent.capabilities.map(item => [item.name, item.asksAgain, item.newLines])).toEqual([['http', true, ['GET /mine (account)']], ['accounts', true, ['route GET /mine']], ['personalData', true, ['wishes']]])
    await expect(installModulePackage(ctx(), more, trusting(), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: http (GET /mine (account)); accounts (new); personalData (new)' }] })
    // The consent for the version before does not cover it.
    await expect(installModulePackage(ctx(), more, trusting({ capabilities: { http: { on: true } } }), files)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await listModulePackages(ctx(), {})).packages[0]?.version).toBe('0.0.2')
    expect(await installModulePackage(ctx(), more, trusting({ capabilities: { http: { on: true }, accounts: { on: true }, personalData: { on: true } } }), files)).toMatchObject({ version: '0.0.3' })
    // Back to a version that can do less: nothing to agree to, and what it no longer declares is forgotten.
    expect(await installModulePackage(ctx(), update, trusting(), files)).toMatchObject({ version: '0.0.2', asksForMore: false })
    expect((await test.owner.select({ capability: tables.moduleCapabilities.capability }).from(tables.moduleCapabilities)).map(row => row.capability)).toEqual(['http'])
  })

  it('asks again when an update’s own actor may do more (decision 0011)', async () => {
    const grants = signed({ version: '0.0.4', uses: ['collections.posts.read', 'media.read'] })
    expect(await inspectModulePackage(ctx(), grants, files)).toMatchObject({ asksForMore: true, newUses: ['collections.posts.read', 'media.read'] })
    await expect(installModulePackage(ctx(), grants, trusting(), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: uses collections.posts.read, media.read' }] })
    expect(await installModulePackage(ctx(), grants, trusting({ uses: ['collections.posts.read', 'media.read'] }), files)).toMatchObject({ version: '0.0.4' })
    // One more grant: only it is new, and only it needs agreeing to again.
    const publish = signed({ version: '0.0.5', uses: ['collections.posts.publish', 'collections.posts.read', 'media.read'] })
    expect(await inspectModulePackage(ctx(), publish, files)).toMatchObject({ newUses: ['collections.posts.publish'] })
    await expect(installModulePackage(ctx(), publish, trusting({ uses: ['collections.posts.read', 'media.read'] }), files)).rejects.toMatchObject({ code: 'VALIDATION' })
    // Back to the version the next tests expect.
    expect(await installModulePackage(ctx(), signed({ version: '0.0.2' }), trusting(), files)).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('asks again when an update adds a user role, an ability of one, or widens what a role can give (decision 0009)', async () => {
    const http = { need: 'required' as const, params: {}, lines: ['GET /hello (public)'] }
    const accounts = (lines: string[]) => ({ need: 'required' as const, params: {}, lines })
    const staff = ['role staff', 'role staff per locations', 'role staff: bookings.read']
    const groups = signed({ version: '0.0.9', capabilities: { http, accounts: accounts(staff) } })
    expect((await inspectModulePackage(ctx(), groups, files)).consent.capabilities.find(item => item.name === 'accounts')).toMatchObject({ asksAgain: true, newLines: staff })
    await expect(installModulePackage(ctx(), groups, trusting({ capabilities: { http: { on: true } } }), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: accounts (new)' }] })
    expect(await installModulePackage(ctx(), groups, trusting({ capabilities: { http: { on: true }, accounts: { on: true } } }), files)).toMatchObject({ version: '0.0.9' })
    // A new ability of the role, then a manager who can give staff: only that is new, and needs agreeing to again.
    const ability = signed({ version: '0.0.10', capabilities: { http, accounts: accounts([...staff, 'role staff: bookings.cancel']) } })
    expect((await inspectModulePackage(ctx(), ability, files)).consent.capabilities.find(item => item.name === 'accounts')).toMatchObject({ asksAgain: true, newLines: ['role staff: bookings.cancel'] })
    await expect(installModulePackage(ctx(), ability, trusting({ capabilities: { http: { on: true } } }), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'Not agreed to: accounts (role staff: bookings.cancel)' }] })
    const assigns = signed({ version: '0.0.11', capabilities: { http, accounts: accounts([...staff, 'role manager', 'role manager can give staff', 'shared role staff']) } })
    expect((await inspectModulePackage(ctx(), assigns, files)).consent.capabilities.find(item => item.name === 'accounts')).toMatchObject({ newLines: ['role manager', 'role manager can give staff', 'shared role staff'] })
    await expect(installModulePackage(ctx(), assigns, trusting({ capabilities: { http: { on: true } } }), files)).rejects.toMatchObject({ code: 'VALIDATION' })
    // An update with fewer: nothing to agree to. Back to the version the next tests expect.
    expect(await installModulePackage(ctx(), signed({ version: '0.0.2' }), trusting(), files)).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('lists where an update shows in the admin for information, and asks nothing again for it (decision 0012)', async () => {
    const places = signed({ version: '0.0.7', dashPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] } })
    expect(await inspectModulePackage(ctx(), places, files)).toMatchObject({
      previousVersion: '0.0.2',
      dashPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] },
      newDashPlaces: { widgets: ['to-ship'], panels: ['forms'], settings: ['general'] },
      newUses: [],
      asksForMore: false
    })
    // Run with the editor's own rights, they reach no new data: nothing more to agree to.
    expect(await installModulePackage(ctx(), places, trusting(), files)).toMatchObject({ version: '0.0.7' })
    expect(await inspectModulePackage(ctx(), signed({ version: '0.0.8', dashPlaces: { widgets: ['to-ship', 'today'], panels: ['forms'], settings: ['general'] } }), files)).toMatchObject({ newDashPlaces: { widgets: ['today'] } })
    // The dashPlaces entry of the declaration is for information too: new places ask nothing (decision 0011).
    const declared = signed({ version: '0.0.8', capabilities: { ...manifest.capabilities, dashPlaces: { need: 'required', params: {}, lines: ['widgets to-ship', 'widgets today'] } } })
    expect(await inspectModulePackage(ctx(), declared, files)).toMatchObject({ asksForMore: false })
    // A list of a kind this SHADE doesn't know could not be shown: refused.
    await expect(inspectModulePackage(ctx(), signed({ dashPlaces: { toolbar: ['x'] } as never }), files)).rejects.toMatchObject({ code: 'VALIDATION' })
    // Back to the version the next tests expect.
    expect(await installModulePackage(ctx(), signed({ version: '0.0.2' }), trusting(), files)).toMatchObject({ version: '0.0.2', asksForMore: false })
  })

  it('installs a module that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0012)', async () => {
    // Packages that declare only what these checks look at: the collections they share and their own actor's uses.
    const declaring = (changes: Partial<ModulePackage>, shared: string[] = []) =>
      signed({ capabilities: shared.length ? { sharedCollections: { need: 'required', params: {}, lines: shared } } : {}, uses: [], ...changes })
    const shelf = (version: string, shared: string[]) => declaring({ name: 'shelf', version }, shared)
    const reader = (version: string, uses: string[], range = '^1.0.0') => declaring({ name: 'reader', version, requires: { shelf: range }, uses })

    // Before the module it builds on is installed: refused, naming both.
    await expect(inspectModulePackage(ctx(), reader('0.1.0', ['collections.shelf-items.read']), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: 'reader requires shelf ^1.0.0: install shelf first' }] })

    // Sharing a collection is on the provider's consent, and asks again when an update shares more.
    expect(await inspectModulePackage(ctx(), shelf('1.2.0', ['shelf-items']), files)).toMatchObject({ capabilities: { sharedCollections: { lines: ['shelf-items'] } }, asksForMore: true })
    await installModulePackage(ctx(), shelf('1.2.0', ['shelf-items']), trusting({ capabilities: { sharedCollections: { on: true } } }), files)
    expect((await inspectModulePackage(ctx(), shelf('1.3.0', ['shelf-items', 'shelf-notes']), files)).consent.capabilities).toMatchObject([{ name: 'sharedCollections', asksAgain: true, newLines: ['shelf-notes'] }])

    // The consent names the module it builds on, and which of its shared collections its own actor uses.
    expect(await inspectModulePackage(ctx(), reader('0.1.0', ['collections.shelf-items.read', 'collections.posts.read']), files)).toMatchObject({
      requires: [{ name: 'shelf', range: '^1.0.0', installed: '1.2.0' }],
      sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['read'] }],
      newUses: ['collections.posts.read', 'collections.shelf-items.read']
    })
    // A collection the other module does not share, or a version it does not work with: refused, naming both.
    await expect(inspectModulePackage(ctx(), reader('0.1.0', ['collections.shelf-notes.read']), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'uses', message: 'reader uses collections.shelf-notes.read, a collection of shelf that shelf does not share' }] })
    await expect(inspectModulePackage(ctx(), reader('0.1.0', [], '^3.0.0'), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: 'reader requires shelf ^3.0.0, and shelf 1.2.0 is installed' }] })
    // A range that isn't within one major version of shelf: refused, even though shelf 1.2.0 lies in it.
    for (const range of ['*', '>=1.0.0', '>=1.0.0 <3.0.0', '^1.0.0 || ^2.0.0']) {
      await expect(inspectModulePackage(ctx(), reader('0.1.0', [], range), files), range).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'requires', message: expect.stringContaining(`Module "reader" requires "shelf" "${range}": a module requires another with a range within one major version of it`) }] })
    }

    await installModulePackage(ctx(), reader('0.1.0', ['collections.shelf-items.read']), trusting({ uses: ['collections.shelf-items.read'] }), files)
    // An update that starts using more of a shared collection asks again, like any new grant.
    const more = reader('0.2.0', ['collections.shelf-items.create', 'collections.shelf-items.read'])
    expect(await inspectModulePackage(ctx(), more, files)).toMatchObject({ asksForMore: true, newUses: ['collections.shelf-items.create'], sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['create', 'read'] }] })
    await expect(installModulePackage(ctx(), more, trusting({ uses: ['collections.shelf-items.read'] }), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'accepted', message: 'Not agreed to: uses collections.shelf-items.create' }] })

    // An update of the module built on that the installed one does not work with: refused, naming the one that needs it.
    await expect(inspectModulePackage(ctx(), shelf('2.0.0', ['shelf-items']), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'version', message: 'reader requires shelf ^1.0.0; this is 2.0.0' }] })
    // An update that stops sharing a collection an installed module uses (the API would leave that module out at start).
    await expect(inspectModulePackage(ctx(), shelf('1.3.0', []), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'capabilities.sharedCollections', message: 'reader uses collections.shelf-items.read, which shelf 1.3.0 does not share' }] })
    // A collection of an installed module it does not require: refused, naming both.
    await expect(inspectModulePackage(ctx(), declaring({ name: 'stranger', version: '0.1.0', uses: ['collections.shelf-items.read'] }), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'uses', message: 'stranger uses collections.shelf-items.read, a collection of shelf, which stranger does not require' }] })

    // The audit records what it builds on and which shared collections it uses.
    const installs = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.install'))
    expect(installs.find(entry => entry.targetId === 'reader')?.meta).toMatchObject({ requires: { shelf: '^1.0.0' }, sharedUses: [{ plugin: 'shelf', collection: 'shelf-items', actions: ['read'] }] })

    // Whose collection it is comes from what the modules share, not only from the slug: shelf may name one
    // shelf-extra-books, and a module requiring both shelf and shelf-extra uses it as shelf's.
    await installModulePackage(ctx(), shelf('1.2.1', ['shelf-extra-books', 'shelf-items']), trusting({ capabilities: { sharedCollections: { on: true } } }), files)
    await installModulePackage(ctx(), declaring({ name: 'shelf-extra', version: '1.0.0' }), trusting(), files)
    expect(await inspectModulePackage(ctx(), declaring({ name: 'both', version: '0.1.0', requires: { 'shelf': '^1.0.0', 'shelf-extra': '^1.0.0' }, uses: ['collections.shelf-extra-books.read'] }), files)).toMatchObject({
      sharedUses: [{ plugin: 'shelf', collection: 'shelf-extra-books', actions: ['read'] }]
    })

    // A module named constructor is no one's requirement unless named (a plain object's lookup would find Object).
    expect(await inspectModulePackage(ctx(), declaring({ name: 'constructor', version: '0.1.0' }), files)).toMatchObject({ name: 'constructor', requires: [] })

    // Back to the packages the next tests expect.
    await removeModulePackage(ctx(), 'reader')
    await removeModulePackage(ctx(), 'shelf-extra')
    await removeModulePackage(ctx(), 'shelf')
  })

  it('refuses an update that closes a cycle of requirements, which the next start would leave out whole (decision 0012)', async () => {
    const declaring = (changes: Partial<ModulePackage>) => signed({ capabilities: {}, uses: [], ...changes })
    await installModulePackage(ctx(), declaring({ name: 'loop-b', version: '1.0.0' }), trusting(), files)
    await installModulePackage(ctx(), declaring({ name: 'loop-a', version: '1.0.0', requires: { 'loop-b': '^1.0.0' } }), trusting(), files)
    // loop-a is installed and 1.1.0 fits its range: only the cycle is wrong.
    await expect(inspectModulePackage(ctx(), declaring({ name: 'loop-b', version: '1.1.0', requires: { 'loop-a': '^1.0.0' } }), files)).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [{ path: 'requires', message: expect.stringMatching(/^Modules "loop-[ab]" → "loop-[ab]" → "loop-[ab]" would require each other in a cycle$/) }]
    })
    await removeModulePackage(ctx(), 'loop-a')
    await removeModulePackage(ctx(), 'loop-b')
  })

  it('refuses an update whose data migrations it must find done are not, so the version installed keeps running (decision 0002 point 9.2)', async () => {
    const declaring = (changes: Partial<ModulePackage>) => signed({ capabilities: {}, uses: [], ...changes })
    const contracting = declaring({ name: 'ledger', version: '2.0.0', contractAfter: { prices: 2 } })
    // A first install has no data of its own to wait for.
    expect(await inspectModulePackage(ctx(), contracting, files)).toMatchObject({ name: 'ledger' })
    // Its schema migrations ran: from now on its marks count.
    await test.owner.execute(sql.raw('create table drizzle.__drizzle_migrations_ledger (id serial primary key, hash text not null, created_at bigint)'))
    await test.owner.execute(sql.raw(`insert into drizzle.__drizzle_migrations_ledger (hash, created_at) values ('a', 1700000000000)`))
    try {
      await installModulePackage(ctx(), declaring({ name: 'ledger', version: '1.0.0' }), trusting(), files)
      await test.owner.insert(tables.dataMigrationsTable).values({ id: 'ledger:prices', version: 2, state: 'running' })
      await expect(installModulePackage(ctx(), contracting, trusting(), files)).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('its data migration prices must be done at version 2 or later first (version 2 is running)') })
      expect(await test.owner.select({ version: tables.modulePackages.version }).from(tables.modulePackages).where(eq(tables.modulePackages.name, 'ledger'))).toEqual([{ version: '1.0.0' }])
      await test.owner.update(tables.dataMigrationsTable).set({ state: 'done', finishedAt: new Date() }).where(eq(tables.dataMigrationsTable.id, 'ledger:prices'))
      expect(await installModulePackage(ctx(), contracting, trusting(), files)).toMatchObject({ version: '2.0.0' })
    } finally {
      await test.owner.delete(tables.modulePackages).where(eq(tables.modulePackages.name, 'ledger'))
      await test.owner.delete(tables.dataMigrationsTable)
      await test.owner.execute(sql.raw('drop table if exists drizzle.__drizzle_migrations_ledger'))
    }
  })

  it('refuses the name of an untrusted module installed since this process started (decision 0011)', async () => {
    // In untrusted_modules, not yet in this process's catalog: a sandbox upload another container took.
    await test.owner.insert(tables.untrustedModules).values({ name: 'dev-probe', version: '1.0.0', code: '', manifest: {} as never })
    try {
      await expect(inspectModulePackage(ctx(), signed(), files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'name', message: 'An untrusted dev-probe module is installed; remove it first' }] })
      await expect(installModulePackage(ctx(), signed(), trusting(), files)).rejects.toMatchObject({ code: 'VALIDATION' })
    } finally {
      await test.owner.delete(tables.untrustedModules)
    }
  })

  it('loads at start only what still checks out against the trusted keys', async () => {
    expect((await modulePackagesForStart(test, trustedModuleKeys)).packages.map(item => `${item.pkg.name}@${item.pkg.version}`)).toEqual(['dev-probe@0.0.2'])
    const later = await modulePackagesForStart(test, [{ name: 'rg-digital', publicKey: other.publicKey }])
    expect(later.packages).toEqual([])
    expect(later.skipped).toEqual([{ name: 'dev-probe', version: '0.0.2', reason: 'signature', detail: 'Not signed by rg-digital as it is now' }])
  })

  it('installs a package a release key of the image signed as official — trusted, no operator key, no approval — and keeps the signer it was installed under (decision 0019 point 6.1)', async () => {
    const release = generateModuleKeys()
    const releaseKeys = [{ id: 'main', publicKey: release.publicKey, slot: 'main' as const }]
    const officialCtx = testContext(test.db, { actor: testActor('admin'), trustedModuleKeys: [], releaseKeys })
    // The release job puts `kind: "package"` inside the signed bytes; only such a file is an official server package.
    const official = signModulePackage({ ...manifest, name: 'official-probe', kind: 'package' } as unknown as ModulePackage, release.privateKeyPem, 'main')
    const summary = await inspectModulePackage(officialCtx, official, files)
    expect(summary).toMatchObject({ signedBy: 'main', official: true })
    await installModulePackage(officialCtx, official, trusting({ capabilities: { http: { on: true } } }), files)
    // `module_packages.signer` keeps the signer it was installed under, so the label stays true after keys change.
    expect(await test.owner.select({ signer: tables.modulePackages.signer }).from(tables.modulePackages).where(eq(tables.modulePackages.name, 'official-probe'))).toEqual([{ signer: 'official' }])
    expect((await listModulePackages(officialCtx, {})).packages.find(item => item.name === 'official-probe')).toMatchObject({ signer: 'official', signedBy: 'main' })
    // At start its trust is worked out again: official, beside the operator-signed one, which is unchanged.
    const atStart = await modulePackagesForStart(test, trustedModuleKeys, { releaseKeys })
    expect(atStart.trust['official-probe']).toEqual({ level: 'trusted', by: 'official', key: 'main' })
    expect(atStart.trust['dev-probe']).toEqual({ level: 'trusted', by: 'signature', key: 'rg-digital' })
    // Without the release keys (the production list until the project's keys exist) it is left out, not official.
    expect((await modulePackagesForStart(test, trustedModuleKeys)).skipped.map(item => item.name)).toContain('official-probe')
    await removeModulePackage(officialCtx, 'official-probe')
  })

  it('works trust out from the package and the trusted keys, and refuses a package that claims it (decision 0011)', async () => {
    // At start, each package that still checks out with the trust `trustOf` worked out: the Modules page's badge.
    expect((await modulePackagesForStart(test, trustedModuleKeys)).trust).toEqual({ 'dev-probe': { level: 'trusted', by: 'signature', key: 'rg-digital' } })
    expect((await modulePackagesForStart(test, [])).trust).toEqual({})
    // A package never says it is trusted: signed or not, one that tries is refused, naming the key.
    for (const key of ['trust', 'trusted', 'approval']) {
      const claim = { [key]: key === 'approval' ? { id: 'a1' } : true } as Partial<ModulePackage>
      await expect(inspectModulePackage(ctx(), signed(claim), files)).rejects.toMatchObject({
        code: 'VALIDATION',
        issues: [{ path: key, message: `"${key}" is not allowed: SHADE decides whether a module is trusted, never the module` }]
      })
      await expect(inspectModulePackage(ctx(), { ...manifest, ...claim }, files)).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(installModulePackage(ctx(), signed(claim), trusting(), files)).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    // And one stored with a claim is left out at start as not a package SHADE reads.
    await test.owner.insert(tables.modulePackages).values({ name: 'claims-trust', version: '0.0.1', package: signed({ name: 'claims-trust', trusted: true } as Partial<ModulePackage>) as unknown as Record<string, unknown>, signedBy: 'rg-digital' })
    try {
      const { packages, skipped, trust } = await modulePackagesForStart(test, trustedModuleKeys)
      expect(packages.map(item => item.pkg.name)).toEqual(['dev-probe'])
      expect(skipped).toEqual([{ name: 'claims-trust', version: '0.0.1', reason: 'invalid', detail: '"trusted" is not allowed: SHADE decides whether a module is trusted, never the module' }])
      expect(Object.keys(trust)).toEqual(['dev-probe'])
    } finally {
      await test.owner.delete(tables.modulePackages).where(eq(tables.modulePackages.name, 'claims-trust'))
    }
  })

  it('says why it left a package out at start, on the Modules screen too, and asks no restart for it', async () => {
    // Stored as they would be by an older SHADE or by hand: each fails one check. pads-left carries its changed
    // module.mjs in storage too, so the start reads it and refuses its import.
    const padsLeft = variant({ name: 'pads-left' }, { 'module.mjs': `import pad from "left-pad";\n${files.get('module.mjs')!.toString('utf8')}` })
    await storeFiles(test.owner, contentsByHash(padsLeft.manifest, padsLeft.files))
    const broken = {
      'old-shade': signed({ name: 'old-shade', shade: '^99.0.0' }),
      'pads-left': padsLeft.manifest,
      'not-signed': { ...manifest, name: 'not-signed' },
      'not-a-package': { format: 2, name: 'not-a-package' }
    }
    await test.owner.insert(tables.modulePackages).values(Object.entries(broken).map(([name, file]) => ({ name, version: '0.0.1', package: file as Record<string, unknown>, signedBy: 'rg-digital' })))
    try {
      const { packages, skipped } = await modulePackagesForStart(test, trustedModuleKeys)
      expect(packages.map(item => item.pkg.name)).toEqual(['dev-probe'])
      expect(skipped).toEqual([
        { name: 'not-a-package', version: '0.0.1', reason: 'invalid', detail: expect.any(String) },
        { name: 'not-signed', version: '0.0.1', reason: 'signature', detail: 'Only server packages signed with a trusted key can be installed as trusted modules' },
        { name: 'old-shade', version: '0.0.1', reason: 'shade', detail: expect.stringMatching(/^This package works with SHADE \^99\.0\.0; this is SHADE /) },
        { name: 'pads-left', version: '0.0.1', reason: 'modules', detail: 'This package imports modules this SHADE doesn\'t share: left-pad' }
      ])

      // The API passes them on as it left them out (the capabilities check is its own: apps/api/src/module-packages.ts).
      const leftOut = { ...Object.fromEntries(skipped.map(({ name, ...why }) => [name, why])), 'dev-probe': { version: '0.0.2', reason: 'capabilities' as const, detail: 'its module.mjs can do more' } }
      const listed = await listModulePackages(ctx(), {}, leftOut)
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
      const later = await listModulePackages(ctx(), {}, { ...leftOut, 'dev-probe': { ...leftOut['dev-probe'], version: '0.0.1' } })
      expect(later.packages.find(item => item.name === 'dev-probe')).toMatchObject({ active: false, leftOut: null })
      expect(later.restartPending).toBe(true)
    } finally {
      for (const name of Object.keys(broken)) await test.owner.delete(tables.modulePackages).where(eq(tables.modulePackages.name, name))
    }
  })

  it('removes a package, which stops after a restart, and restarts on request', async () => {
    // A removed package doesn't stay on (architecture review, bug 7); its settings stay.
    await test.owner.insert(tables.modules).values({ name: 'dev-probe', enabled: true, settings: { kept: true } })
    // Its team roles go, and their members are deactivated, kept with their history (module roles).
    await test.owner.insert(tables.teamRoles).values({ key: 'dev-probe.clerk', name: 'Clerk', module: 'dev-probe' })
    const [carl] = await test.owner.insert(tables.teamMembers).values({ email: 'carl@example.test', name: 'Carl', role: 'editor', customRole: 'dev-probe.clerk' }).returning()
    await removeModulePackage(ctx(), 'dev-probe')
    expect(await test.owner.select({ enabled: tables.modules.enabled, settings: tables.modules.settings }).from(tables.modules).where(eq(tables.modules.name, 'dev-probe')))
      .toEqual([{ enabled: false, settings: { kept: true } }])
    expect(await test.owner.select().from(tables.teamRoles).where(eq(tables.teamRoles.module, 'dev-probe'))).toEqual([])
    expect(await test.owner.select({ active: tables.teamMembers.active, customRole: tables.teamMembers.customRole }).from(tables.teamMembers).where(eq(tables.teamMembers.id, carl!.id)))
      .toEqual([{ active: false, customRole: null }])
    expect((await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.remove'))).map(entry => entry.meta)).toContainEqual({ version: '0.0.2', roles: 1, deactivated: 1 })
    await expect(removeModulePackage(ctx(), 'dev-probe')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await listModulePackages(ctx(), { 'dev-probe': '0.0.2' })).toEqual({ packages: [], restartPending: true })

    expect(await latestRestartRequest(test)).toBeNull()
    await expect(requestRestart(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const { requestedAt } = await requestRestart(ctx())
    expect((await latestRestartRequest(test))?.toISOString()).toBe(requestedAt)
  })

  it('counts an install and a removal in the request that makes them, though it keeps what it read (decision 0019 point 8.3)', async () => {
    const request = openStep(ctx())
    const probe = asModule(request, 'dev-probe')
    expect(await hasCapability(probe, 'http')).toBe(false)
    await installModulePackage(request, signed(), trusting({ capabilities: { http: { on: true } } }), files)
    expect(await hasCapability(probe, 'http')).toBe(true)
    await removeModulePackage(request, 'dev-probe')
    expect(await hasCapability(probe, 'http')).toBe(false)
  })
})
