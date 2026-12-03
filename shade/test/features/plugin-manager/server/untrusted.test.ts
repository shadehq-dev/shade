// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../../exports/manifest-parts.ts'
import { desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { holdLock } from '../../../testing/locks.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import { installedPlugins, definePlugin, isUntrustedPlugin, loadPlugins, setPluginSwitch, setUntrustedPlugins } from '../../../../kernel/plugins/index.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { realtimeChannel } from '../../../../features/realtime/server/updates.ts'
import { SandboxPackageFile } from '../../../../features/plugin-manager/shared/untrusted.ts'
import { clearCollections, listCollections, registerCollections } from '../../../../features/entries/shared/index.ts'
import { probePosts } from '../../../testing/fixtures/plugins/entry-probe/shared/collections.ts'
import { getSwitches, listPlugins, refreshPluginSwitch, updatePluginSettings } from '../../../../features/plugin-manager/server/plugins.ts'
import { setPluginEnabled, uninstallPlugin } from '../../../../features/plugin-manager/server/turn-off.ts'
import {
  allowedHostsOf,
  checkSandboxPackage,
  exportUntrustedPluginData,
  getUntrustedPluginSettings,
  installSandboxPackage,
  listUntrustedPluginRows,
  removeUntrustedPlugin,
  sandboxCall,
  stopUntrustedPlugin,
  updateUntrustedPluginSettings,
  sandboxScheduleProblems,
  untrustedPluginOf,
  untrustedPluginsVersion
} from '../../../../features/plugin-manager/server/untrusted.ts'
import { generatePluginKeys, signPluginFile } from '../../../../features/plugin-manager/server/signatures.ts'
import { getUntrustedPluginPage, listUntrustedPluginPages, saveUntrustedPluginPage } from '../../../../features/plugin-manager/server/plugin-pages.ts'
import { asPlugin, inTransaction, openStep } from '../../../../kernel/context.ts'
import { hasCapability } from '../../../../features/plugin-manager/server/capabilities.ts'
import { mediaFilesDeleted } from '../../../../features/media/server/deleted-files.ts'
import { runQueuedJobs } from '../../../../kernel/queue/queue.ts'
import { testActor, testContext } from '../../../testing/context.ts'

const builtIn = definePlugin({
  name: 'billing',
  version: '1.0.0',
  description: 'Sends invoices.',
  // Read models (decision 0012), which core serves under the plugin's prefix: /api/v1/content/billing/…
  read: {
    routes: [
      { path: '/invoices', summary: 'Its query back', handler: async (_ctx, request) => ({ query: request.query }) },
      { path: '/invoices.css', summary: 'A stylesheet', handler: async () => new Response('.x{}', { headers: { 'content-type': 'text/css' } }) }
    ]
  }
})

/** Its declaration: a public route, its kv and one host; `extra` adds more (`content: {}`). */
const declared = (extra: Record<string, unknown> = {}) => ({ http: {}, kv: { data: { personal: 'none', purpose: 'The last forecast' } }, network: { hosts: ['api.open-meteo.com'] }, ...extra })

const file = (changes: Record<string, unknown> = {}) => ({
  format: 1,
  formatVersion: 2,
  name: 'weather',
  version: '1.0.0',
  description: 'Shows the forecast.',
  capabilities: declared(),
  settings: { fields: [{ kind: 'text', name: 'apiKey', label: 'API key', required: true }, { kind: 'text', name: 'city', label: 'City' }], secrets: ['apiKey'] },
  routes: [{ method: 'GET', path: '/forecast', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000 } }],
  code: 'export default { fetch() { return new Response("{}") } }',
  ...changes
})

const noSandbox = { route: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), event: async () => {}, health: async () => ({ ok: true }), schedule: async () => {} }

describe('the plugin file', () => {
  it('accepts a complete file', () => {
    expect(SandboxPackageFile.safeParse(file()).success).toBe(true)
  })

  it('refuses what a sandboxed plugin may not have', () => {
    const issues = (changes: Record<string, unknown>) => SandboxPackageFile.safeParse(file(changes)).error?.issues.map(issue => issue.message) ?? []
    expect(issues({ routes: [{ method: 'GET', path: '/x', auth: 'public' }] })).toContain('A public route needs a rate limit')
    // Its declaration is required, names only capabilities this SHADE knows, and lists its hosts itself.
    expect(issues({ capabilities: undefined })).toEqual(['Invalid input: expected record, received undefined'])
    expect(issues({ capabilities: declared({ mindReading: {} }) })).toEqual(['Unrecognized key: "mindReading"'])
    expect(issues({ network: { hosts: ['api.open-meteo.com'] } })).toEqual(['Unrecognized key: "network"'])

    expect(issues({ settings: { fields: [{ kind: 'image', name: 'logo', label: 'Logo' }], secrets: [] } }).length).toBeGreaterThan(0)
    expect(issues({ name: 'Weather App' })).toContain('Use lowercase letters, digits and dashes')
    expect(issues({ extra: true }).length).toBeGreaterThan(0)
  })

  it('reads format version 2 only, which hears events in on (decision 0014)', () => {
    const issues = (changes: Record<string, unknown>) => SandboxPackageFile.safeParse(file(changes)).error?.issues.map(issue => issue.message) ?? []
    expect(issues({ on: ['entries.entry.published'] })).toEqual([])
    expect(issues({ on: ['weather.forecast.changed'] })).toContain('weather.forecast.changed is an event of the plugin itself')
    expect(issues({ on: ['published'] }).length).toBeGreaterThan(0)
    // Version 1, with its hooks, is gone (batch K2): a file without version 2 is refused, saying so.
    const refused = 'Only a sandbox package of formatVersion 2 is read: build it again, with the events it hears in on'
    expect(issues({ formatVersion: undefined })).toContain(refused)
    expect(issues({ formatVersion: 1 })).toContain(refused)
    expect(issues({ formatVersion: 3 })).toContain(refused)
    expect(issues({ hooks: ['onPublish'] }).length).toBeGreaterThan(0)
  })
})

describe('a sandbox package\'s schedules (decision 0011 point 20)', () => {
  const issues = (changes: Record<string, unknown>) => SandboxPackageFile.safeParse(file(changes)).error?.issues.map(issue => issue.message) ?? []
  const every = (name: string, intervalMinutes: number) => ({ name, intervalMinutes })

  it('takes at most 5, by interval or cron, none more often than every 15 minutes, each name once', () => {
    expect(issues({ schedules: [every('refresh', 15), { name: 'report', cron: '0 3 * * *', timeZone: 'Europe/Amsterdam' }] })).toEqual([])
    expect(issues({ schedules: [every('refresh', 14)] })).toContain('At most every 15 minutes')
    expect(issues({ schedules: ['a', 'b', 'c', 'd', 'e', 'f'].map(name => every(`run-${name}`, 60)) })).toContain('At most 5 schedules')
    expect(issues({ schedules: [every('refresh', 60), every('refresh', 30)] })).toContain('Listed twice')
    // Never every second, nor both kinds at once.
    expect(issues({ schedules: [{ name: 'refresh', intervalMs: 1000 }] }).length).toBeGreaterThan(0)
    expect(issues({ schedules: [{ name: 'refresh', intervalMinutes: 60, cron: '0 3 * * *' }] }).length).toBeGreaterThan(0)
  })

  it('refuses a cron expression that can run more often than every 15 minutes, or that SHADE cannot read', () => {
    expect(sandboxScheduleProblems({ name: 'report', cron: '*/15 * * * *' })).toEqual([])
    expect(sandboxScheduleProblems({ name: 'report', cron: '*/10 * * * *' })).toEqual(['schedule report can run more often than every 15 minutes'])
    // Ten minutes from 23:55 to 00:05.
    expect(sandboxScheduleProblems({ name: 'report', cron: '5,55 0,23 * * *' })).toEqual(['schedule report can run more often than every 15 minutes'])
    expect(sandboxScheduleProblems({ name: 'report', cron: '0 0 3 * * *' })[0]).toContain('SHADE\'s cron has no seconds')
    expect(sandboxScheduleProblems({ name: 'report', cron: '0 3 * * *', timeZone: 'Mars/Olympus' })[0]).toContain('is not a time zone SHADE knows')
    expect(sandboxScheduleProblems({ name: 'refresh', intervalMinutes: 5 })).toEqual(['schedule refresh runs more often than every 15 minutes'])
  })

  it('runs as a call into its sandbox, never a stored package that runs too often', async () => {
    const asked: string[] = []
    const sandbox = { ...noSandbox, schedule: async (plugin: string, name: string) => void asked.push(`${plugin} ${name}`) }
    const row = (schedules: unknown[]) => ({ name: 'weather', version: '1.0.0', manifest: SandboxPackageFile.parse(file({ schedules, capabilities: declared({ schedule: {} }) })), createdAt: new Date() })
    const plugin = untrustedPluginOf(row([every('refresh', 60), { name: 'report', cron: '0 3 * * *' }]), sandbox)
    expect(plugin.schedules?.map(({ run: _run, ...schedule }) => schedule)).toEqual([{ name: 'refresh', intervalMs: 3_600_000 }, { name: 'report', cron: '0 3 * * *' }])
    // A stored manifest is not parsed again: one changed in the database after its upload is checked when it loads.
    const stored = row([every('refresh', 60)])
    stored.manifest.schedules = [every('refresh', 1)]
    expect(() => untrustedPluginOf(stored, sandbox)).toThrow('schedule refresh runs more often than every 15 minutes')
    expect(asked).toEqual([])
  })
})

describe('uploaded plugins', () => {
  let test: TestDatabase
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')
  const keys = generatePluginKeys()

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([builtIn], { db: test.db, migrate: false, pluginsDir: '.' })
  })
  afterAll(async () => {
    setUntrustedPlugins([])
    setPluginSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    setUntrustedPlugins([])
    await test.owner.delete(tables.untrustedPlugins)
    // kv is every plugin's table, kept apart from the untrusted plugins' rows (decision 0013 point 14).
    await test.owner.delete(tables.pluginKvData)
    await test.owner.delete(tables.plugins)
    await test.owner.delete(tables.untrustedPluginSettings)
  })

  const as = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, {
    actor: testActor(role),
    vault,
    trustedPluginKeys: [{ name: 'rg-digital', publicKey: keys.publicKey }]
  })

  /** What the API does after a change: the untrusted plugins join the catalog. */
  async function reload() {
    setUntrustedPlugins((await listUntrustedPluginRows(test)).map(row => untrustedPluginOf(row, noSandbox)))
    await refreshPluginSwitch(test)
  }

  /** Switched on, settings or not: the bridge answers only a plugin that is on (decision 0011). */
  async function switchOn(name = 'weather') {
    await test.owner.insert(tables.plugins).values({ name, enabled: true, settings: {} }).onConflictDoUpdate({ target: tables.plugins.name, set: { enabled: true } })
    await refreshPluginSwitch(test)
  }

  it('refuses uploads until an admin allows them', async () => {
    await expect(checkSandboxPackage(as(), file())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateUntrustedPluginSettings(as('editor'), { allowUntrusted: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    expect(await checkSandboxPackage(as(), file())).toMatchObject({ name: 'weather', capabilities: ['kv', 'network:request'], hosts: ['api.open-meteo.com'], installed: null, asksForMore: true })
    const audit = await test.owner.select().from(tables.auditLog)
    expect(audit.map(entry => entry.action)).toContain('plugins.untrusted')
  })

  it('refuses an untrusted install in flight when untrusted plugins stop being allowed meanwhile (the concurrency pass)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    // An admin unchecks it, waiting for the plugins' lock; an install checks the setting (still allowed) and waits behind.
    const lock = await holdLock(test.db, 'plugins')
    const unchecking = updateUntrustedPluginSettings(as(), { allowUntrusted: false })
    await lock.waiting(1)
    const installing = installSandboxPackage(as(), { file: file(), confirm: 'weather' })
    await lock.waiting(2)
    await lock.release()
    await unchecking
    // The uncheck stored first: the install, checking again under the lock, is refused.
    await expect(installing).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'pluginManager.errors.untrustedNotAllowed' })
    expect(await test.owner.select().from(tables.untrustedPlugins)).toEqual([])
  })

  it('installs after the typed consent, switched off, in the catalog', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await expect(installSandboxPackage(as(), { file: file(), confirm: 'wether' })).rejects.toMatchObject({ code: 'VALIDATION' })
    const before = await untrustedPluginsVersion(test)
    await installSandboxPackage(as(), { file: file(), confirm: 'weather' })
    expect(await untrustedPluginsVersion(test)).not.toBe(before)
    await reload()

    expect(isUntrustedPlugin('weather')).toBe(true)
    const listed = (await listPlugins(as())).find(plugin => plugin.name === 'weather')
    expect(listed).toMatchObject({ enabled: false, needsSetup: true, untrusted: { capabilities: ['kv', 'network:request'], hosts: ['api.open-meteo.com'] } })
    // The admin's switch knows it, off (cleanup step 6: one switch for every kind of plugin).
    expect(await getSwitches(as())).toMatchObject({ known: expect.arrayContaining(['weather']), plugins: expect.not.arrayContaining(['weather']) })
    // It is switched and set up like any other plugin.
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    await setPluginEnabled(as(), 'weather', { enabled: true })
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')?.enabled).toBe(true)
    expect((await getSwitches(as())).plugins).toContain('weather')
    const audit = await test.owner.select().from(tables.auditLog)
    expect(audit.find(entry => entry.action === 'plugins.install')?.meta).toMatchObject({ version: '1.0.0', capabilities: ['kv', 'network:request'], hosts: ['api.open-meteo.com'] })
  })

  it('counts an install and a removal in the request that makes them, though it keeps what it read (decision 0019 point 8.3)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    const request = openStep(as())
    const weather = asPlugin(request, 'weather')
    expect(await hasCapability(weather, 'kv')).toBe(false)
    await installSandboxPackage(request, { file: file(), confirm: 'weather' })
    expect(await hasCapability(weather, 'kv')).toBe(true)
    await removeUntrustedPlugin(request, 'weather', { confirm: 'weather' })
    expect(await hasCapability(weather, 'kv')).toBe(false)
  })

  it('adds admin pages described with fields, saved into its own storage (decision 0011)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    const withPage = file({
      capabilities: declared({ adminPages: {} }),
      adminPages: [{
        slug: 'stations',
        title: { en: 'Weather stations', nl: 'Weerstations' },
        icon: 'i-lucide-map-pin',
        fields: [
          { kind: 'text', name: 'station', label: 'Station', required: true },
          { kind: 'number', name: 'refreshMinutes', label: 'Refresh every (minutes)', min: 5, max: 120 }
        ]
      }]
    })
    expect(await checkSandboxPackage(as(), withPage)).toMatchObject({ adminPages: ['Weather stations'], asksForMore: true })
    await installSandboxPackage(as(), { file: withPage, confirm: 'weather' })
    await reload()

    // Listed only while the plugin is on.
    expect(await listUntrustedPluginPages(as())).toEqual([])
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    await setPluginEnabled(as(), 'weather', { enabled: true })
    await refreshPluginSwitch(test)
    expect(await listUntrustedPluginPages(as())).toEqual([{ plugin: 'weather', slug: 'stations', title: { en: 'Weather stations', nl: 'Weerstations' }, icon: 'i-lucide-map-pin' }])

    expect(await getUntrustedPluginPage(as(), 'weather', 'stations')).toMatchObject({ values: {}, fields: [{ name: 'station' }, { name: 'refreshMinutes' }] })
    await expect(saveUntrustedPluginPage(as(), 'weather', 'stations', { values: { station: '', refreshMinutes: 1 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const saved = await saveUntrustedPluginPage(as(), 'weather', 'stations', { values: { station: 'De Bilt', refreshMinutes: 15, sneaky: 'dropped' } })
    expect(saved.values).toEqual({ station: 'De Bilt', refreshMinutes: 15 })
    // The plugin reads it from its own kv.
    expect(await sandboxCall({ db: test.db } as never, 'weather', 'kv.get', { key: 'admin:stations' })).toEqual({ station: 'De Bilt', refreshMinutes: 15 })
    const audit = await test.owner.select().from(tables.auditLog)
    expect(audit.filter(entry => entry.action === 'plugins.page').at(-1)).toMatchObject({ targetId: 'weather', meta: { page: 'stations' } })

    // Saved on a page loaded before that save (the concurrency pass): refused, and what was saved stays.
    await expect(saveUntrustedPluginPage(as(), 'weather', 'stations', { values: { station: 'Eelde', refreshMinutes: 15 }, baseUpdatedAt: null }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    const loaded = await getUntrustedPluginPage(as(), 'weather', 'stations')
    expect(loaded).toMatchObject({ values: { station: 'De Bilt' }, updatedAt: saved.updatedAt })
    await saveUntrustedPluginPage(as(), 'weather', 'stations', { values: { station: 'Eelde', refreshMinutes: 15 }, baseUpdatedAt: loaded.updatedAt })
    await expect(saveUntrustedPluginPage(as(), 'weather', 'stations', { values: { station: 'Vlissingen', refreshMinutes: 15 }, baseUpdatedAt: loaded.updatedAt }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect((await getUntrustedPluginPage(as(), 'weather', 'stations')).values).toEqual({ station: 'Eelde', refreshMinutes: 15 })

    await expect(getUntrustedPluginPage(as(), 'weather', 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(getUntrustedPluginPage(as('editor'), 'weather', 'stations')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('installs a plugin signed with a trusted key while uploads are off, and warns when an update loses it (decision 0011)', async () => {
    expect(await getUntrustedPluginSettings(as())).toEqual({ allowUntrusted: false, trustedKeys: ['rg-digital'] })
    const signed = signPluginFile(file(), keys.privateKeyPem, 'rg-digital')
    await expect(checkSandboxPackage(as(), file())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await checkSandboxPackage(as(), signed)).toMatchObject({ signature: { status: 'trusted', key: 'rg-digital' }, losesSignature: false })

    // Changed after signing: refused, also when untrusted plugins are allowed.
    await expect(checkSandboxPackage(as(), { ...signed, code: 'export default { fetch() { return new Response("stolen") } }' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Signed by someone this instance does not trust: like unsigned.
    const stranger = signPluginFile(file(), generatePluginKeys().privateKeyPem, 'someone')
    await expect(checkSandboxPackage(as(), stranger)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await installSandboxPackage(as(), { file: signed, confirm: 'weather' })
    await reload()
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')?.untrusted).toMatchObject({ signedBy: 'rg-digital' })
    const audit = await test.owner.select().from(tables.auditLog)
    expect(audit.filter(entry => entry.action === 'plugins.install').at(-1)?.meta).toMatchObject({ signedBy: 'rg-digital' })

    // An unsigned update needs untrusted plugins allowed, and the consent says it loses the signature.
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    expect(await checkSandboxPackage(as(), stranger)).toMatchObject({ signature: { status: 'unknown', key: 'someone' }, losesSignature: true })
    expect(await checkSandboxPackage(as(), file({ version: '1.1.0' }))).toMatchObject({ signature: { status: 'unsigned', key: null }, losesSignature: true })
    await installSandboxPackage(as(), { file: file({ version: '1.1.0' }), confirm: 'weather' })
    await reload()
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')?.untrusted).toMatchObject({ signedBy: null })
  })

  it('is switched off with the reason when the sandbox stops it, and switching it on clears that (decision 0011)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirm: 'weather' })
    await reload()
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    await setPluginEnabled(as(), 'weather', { enabled: true })

    const before = await untrustedPluginsVersion(test)
    await stopUntrustedPlugin(as(), 'weather', 'it used 90% CPU for a minute (the limit is 50%)')
    // Other processes see the change and reload.
    expect(await untrustedPluginsVersion(test)).not.toBe(before)
    await reload()
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')).toMatchObject({
      enabled: false,
      untrusted: { stoppedReason: 'it used 90% CPU for a minute (the limit is 50%)' }
    })
    const audit = await test.owner.select().from(tables.auditLog)
    expect(audit.find(entry => entry.action === 'plugins.limit')).toMatchObject({ targetId: 'weather', meta: { reason: 'it used 90% CPU for a minute (the limit is 50%)' } })
    expect(audit.map(entry => entry.action)).toContain('plugins.disable')

    await setPluginEnabled(as(), 'weather', { enabled: true })
    await reload()
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')).toMatchObject({ enabled: true, untrusted: { stoppedReason: null } })
    await expect(stopUntrustedPlugin(as(), 'nonexistent', 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('asks again when an update asks for more, and keeps the switch and settings', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirm: 'weather' })
    const same = await checkSandboxPackage(as(), file({ version: '1.0.1' }))
    expect(same).toMatchObject({ installed: { version: '1.0.0' }, asksForMore: false })
    // A new route, a route made public or a new event heard is more the plugin can do (second architecture review).
    const limit = { limit: 60, windowMs: 60_000 }
    const routes = [{ method: 'GET', path: '/forecast', auth: 'public', rateLimit: limit }]
    expect(await checkSandboxPackage(as(), file({ routes: [...routes, { method: 'POST', path: '/reset', auth: 'public', rateLimit: limit }] }))).toMatchObject({ asksForMore: true })
    expect(await checkSandboxPackage(as(), file({ on: ['entries.entry.published'], capabilities: declared({ subscribe: {} }) }))).toMatchObject({ asksForMore: true })
    expect(await checkSandboxPackage(as(), file({ routes }))).toMatchObject({ asksForMore: false })
    const more = await checkSandboxPackage(as(), file({ version: '2.0.0', capabilities: declared({ content: {} }) }))
    expect(more).toMatchObject({ asksForMore: true, capabilities: ['content:read', 'kv', 'network:request'] })
    await installSandboxPackage(as(), { file: file({ version: '2.0.0', capabilities: declared({ content: {} }) }), confirm: 'weather' })
    const [row] = await listUntrustedPluginRows(test)
    expect(row).toMatchObject({ version: '2.0.0' })
  })

  it('refuses the name of a built-in plugin', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await expect(checkSandboxPackage(as(), file({ name: 'billing' }))).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('refuses hosts that are IP addresses or names of the local network', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    for (const host of ['169.254.169.254', '10.0.0.5', 'printer.local', 'db.internal', 'router.home.arpa']) {
      await expect(checkSandboxPackage(as(), file({ capabilities: declared({ network: { hosts: [host] } }) })), host).rejects.toMatchObject({ code: 'VALIDATION' })
    }
  })

  it('lets the plugin call only what it was given', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirm: 'weather' })
    await reload()
    await switchOn()
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    const bridge = { db: test.db, vault } as never

    expect(await sandboxCall(bridge, 'weather', 'kv.get', { key: 'last' })).toBeNull()
    await sandboxCall(bridge, 'weather', 'kv.set', { key: 'last', value: { temp: 12 } })
    await sandboxCall(bridge, 'weather', 'kv.set', { key: 'lastCity', value: 'Utrecht' })
    expect(await sandboxCall(bridge, 'weather', 'kv.get', { key: 'last' })).toEqual({ temp: 12 })
    expect(await sandboxCall(bridge, 'weather', 'kv.list', { prefix: 'last' })).toMatchObject({ keys: [{ key: 'last' }, { key: 'lastCity' }], cursor: null })
    // Page by page, past the first thousand too: the cursor of one page starts the next.
    const first = await sandboxCall(bridge, 'weather', 'kv.list', { prefix: 'last', limit: 1 }) as { keys: { key: string }[], cursor: string }
    expect(first).toMatchObject({ keys: [{ key: 'last' }], cursor: 'last' })
    expect(await sandboxCall(bridge, 'weather', 'kv.list', { prefix: 'last', cursor: first.cursor })).toMatchObject({ keys: [{ key: 'lastCity' }], cursor: null })
    expect(await sandboxCall(bridge, 'weather', 'settings.get')).toEqual({ apiKey: 'k-123', city: 'Utrecht' })

    await expect(sandboxCall(bridge, 'weather', 'content.read', { path: '/billing/invoices' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sandboxCall(bridge, 'weather', 'email.admins', { subject: 'Hi', text: 'Hello' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sandboxCall(bridge, 'weather', 'team.list')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(sandboxCall(bridge, 'weather', 'kv.set', { key: '', value: 1 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sandboxCall(bridge, 'other', 'kv.get', { key: 'last' })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const exported = await exportUntrustedPluginData(as(), 'weather')
    expect(exported).toEqual({ plugin: 'weather', version: '1.0.0', data: { last: { temp: 12 }, lastCity: 'Utrecht' } })
  })

  it('gives an untrusted plugin realtime updates of its routes, and notifications to the admins only (decision 0011 point 21)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    const limit = { limit: 60, windowMs: 60_000 }
    // A realtime topic only on a GET route, from the route's own :params, never cached.
    for (const route of [
      { method: 'POST', path: '/orders/:id', auth: 'public', rateLimit: limit, realtime: 'order:{id}' },
      { method: 'GET', path: '/orders/:id', auth: 'public', rateLimit: limit, realtime: 'order:{number}' },
      { method: 'GET', path: '/orders/:id', auth: 'public', rateLimit: limit, realtime: 'order:{id}', cache: { maxAgeSeconds: 60 } }
    ]) {
      expect(SandboxPackageFile.safeParse(file({ routes: [route] })).success, JSON.stringify(route)).toBe(false)
    }
    const routes = [{ method: 'GET', path: '/orders/:id', auth: 'public', rateLimit: limit, realtime: 'order:{id}' }]
    await installSandboxPackage(as(), { file: file({ routes, capabilities: declared({ realtime: {}, notify: { methods: ['email'] } }) }), confirm: 'weather' })
    await reload()
    await switchOn()
    // Its route says its topic, as a trusted plugin's `realtime` does.
    const route = installedPlugins().find(plugin => plugin.name === 'weather')!.server!.routes!.find(candidate => candidate.path === '/orders/:id')!
    expect(route.realtime?.({ params: { id: '42' }, query: {}, headers: {} } as never)).toBe('order:42')

    const ports = memoryCoordination(manualClock())
    const bridge = { db: test.db, vault, messages: ports.messages } as never
    const heard: string[] = []
    await ports.messages.subscribe(realtimeChannel('weather', 'order:42'), message => void heard.push(message.kind))
    await sandboxCall(bridge, 'weather', 'realtime.send', { topic: 'order:42' })
    expect(heard).toEqual(['changed'])
    await expect(sandboxCall(bridge, 'weather', 'realtime.send', { topic: 'not a topic' })).rejects.toMatchObject({ code: 'VALIDATION' })

    // A planned message goes to each active admin, under the plugin's key; calling it off reaches every copy.
    await test.owner.delete(tables.notifications)
    const [ann, bob] = await test.owner.insert(tables.teamMembers).values([
      { email: 'ann@example.org', name: 'Ann', role: 'admin' },
      { email: 'bob@example.org', name: 'Bob', role: 'admin' },
      { email: 'eve@example.org', name: 'Eve', role: 'editor' }
    ]).returning()
    const at = new Date(Date.now() + 3600_000).toISOString()
    await sandboxCall(bridge, 'weather', 'notify.admins', { subject: 'Storm', text: 'A storm tomorrow', at, key: 'storm' })
    const planned = await test.owner.select().from(tables.notifications)
    expect(planned.map(row => [row.plugin, row.key, row.recipient, row.subject]).sort((a, b) => a[2]!.localeCompare(b[2]!))).toEqual([
      ['weather', `storm:${ann!.id}`, 'ann@example.org', '[weather] Storm'],
      ['weather', `storm:${bob!.id}`, 'bob@example.org', '[weather] Storm']
    ])
    expect(await sandboxCall(bridge, 'weather', 'notify.cancel', { key: 'storm' })).toBe(2)
    expect((await test.owner.select().from(tables.notifications)).map(row => row.status)).toEqual(['cancelled', 'cancelled'])
    // A planned one needs its key; there is no call to write to anyone else.
    await expect(sandboxCall(bridge, 'weather', 'notify.admins', { subject: 'Storm', text: 'x', at })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sandboxCall(bridge, 'weather', 'notify.send', { to: 'someone@example.org' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await test.owner.delete(tables.teamMembers)
  })

  it('refuses realtime and notify calls to an untrusted plugin without the capabilities', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirm: 'weather' })
    await reload()
    await switchOn()
    const bridge = { db: test.db, vault, messages: memoryCoordination(manualClock()).messages } as never
    await expect(sandboxCall(bridge, 'weather', 'realtime.send', { topic: 'order:42' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sandboxCall(bridge, 'weather', 'notify.admins', { subject: 'Hi', text: 'Hello' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('reads a plugin\'s read models by their path under that plugin\'s prefix, with content:read, JSON only', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file({ capabilities: declared({ content: {} }) }), confirm: 'weather' })
    await test.owner.insert(tables.plugins).values({ name: 'billing', enabled: true })
    await reload()
    await switchOn()
    const bridge = { db: test.db, vault } as never
    expect(await sandboxCall(bridge, 'weather', 'content.read', { path: '/billing/invoices', query: { year: '2026' } })).toEqual({ query: { year: '2026' } })
    // Only under the plugin's prefix: core serves no plugin's path without it.
    await expect(sandboxCall(bridge, 'weather', 'content.read', { path: '/invoices' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // An answer of its own that is not JSON (a stylesheet) is no content for a plugin.
    await expect(sandboxCall(bridge, 'weather', 'content.read', { path: '/billing/invoices.css' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(sandboxCall(bridge, 'weather', 'content.read', { path: '/billing/invoices', query: { year: 2026 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sandboxCall(bridge, 'weather', 'content.read', {})).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('is removed with its storage and settings, after the typed name; never uninstalled like a built-in one', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirm: 'weather' })
    await reload()
    await switchOn()
    await sandboxCall({ db: test.db } as never, 'weather', 'kv.set', { key: 'k', value: 1 })
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123' } })
    await expect(uninstallPlugin(as(), 'weather', { confirm: 'weather' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(removeUntrustedPlugin(as(), 'weather', { confirm: 'nope' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await removeUntrustedPlugin(as(), 'weather', { confirm: 'weather' })
    expect(await test.owner.select().from(tables.pluginKvData)).toEqual([])
    expect(await test.owner.select().from(tables.plugins)).toEqual([])
    await reload()
    expect(installedPlugins().map(plugin => plugin.name)).toEqual(['billing'])
  })

  it('answers no bridge call of a plugin that is off, though its sandbox has not stopped it yet (decision 0011)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirm: 'weather' })
    await reload()
    const bridge = { db: test.db, vault } as never
    await expect(sandboxCall(bridge, 'weather', 'kv.get', { key: 'last' })).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The weather plugin is switched off' })
    await expect(sandboxCall(bridge, 'weather', 'settings.get')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await allowedHostsOf({ db: test.db }, 'weather')).toEqual([])
    const [refused] = await test.owner.select().from(tables.pluginRefusals).where(eq(tables.pluginRefusals.plugin, 'weather'))
    expect(refused).toMatchObject({ lastAction: 'plugin.off' })
    await switchOn()
    expect(await sandboxCall(bridge, 'weather', 'kv.get', { key: 'last' })).toBeNull()
    expect(await allowedHostsOf({ db: test.db }, 'weather')).toEqual(['api.open-meteo.com'])
  })

  it('refuses the name of a server package installed or waiting for approval, though it runs only after a restart', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await test.owner.delete(tables.pluginCapabilities).where(eq(tables.pluginCapabilities.plugin, 'weather'))
    try {
      await test.owner.insert(tables.pluginPackages).values({ name: 'weather', version: '2.0.0', package: {}, signedBy: 'rg-digital' })
      await expect(checkSandboxPackage(as(), file())).rejects.toMatchObject({ code: 'VALIDATION', message: '"weather" is the name of a trusted plugin' })
      await expect(installSandboxPackage(as(), { file: file(), confirm: 'weather' })).rejects.toMatchObject({ code: 'VALIDATION' })
      await test.owner.delete(tables.pluginPackages)
      await test.owner.insert(tables.pluginPackagePending).values({ name: 'weather', version: '2.0.0', package: {}, hash: 'h' })
      await expect(installSandboxPackage(as(), { file: file(), confirm: 'weather' })).rejects.toMatchObject({ code: 'VALIDATION' })
      expect(await test.owner.select().from(tables.untrustedPlugins)).toEqual([])
      expect(await test.owner.select().from(tables.pluginCapabilities).where(eq(tables.pluginCapabilities.plugin, 'weather'))).toEqual([])
    } finally {
      await test.owner.delete(tables.pluginPackages)
      await test.owner.delete(tables.pluginPackagePending)
    }
  })

  it('forgets its planned notifications when removed: installed again under its name, none of them is sent (decision 0011)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file({ capabilities: declared({ notify: { methods: ['email'] } }) }), confirm: 'weather' })
    await reload()
    await switchOn()
    await test.owner.delete(tables.notifications)
    await test.owner.insert(tables.teamMembers).values({ email: 'ann@example.org', name: 'Ann', role: 'admin' })
    try {
      const bridge = { db: test.db, vault } as never
      await sandboxCall(bridge, 'weather', 'notify.admins', { subject: 'Storm', text: 'A storm tomorrow', at: new Date(Date.now() + 3600_000).toISOString(), key: 'storm' })
      expect(await test.owner.select().from(tables.notifications)).toHaveLength(1)
      await removeUntrustedPlugin(as(), 'weather', { confirm: 'weather' })
      expect(await test.owner.select().from(tables.notifications)).toEqual([])
      const [removed] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'plugins.remove')).orderBy(desc(tables.auditLog.createdAt))
      expect(removed?.meta).toMatchObject({ version: '1.0.0', notifications: 1, kvKeys: 0 })
    } finally {
      await test.owner.delete(tables.teamMembers)
    }
  })

  it('asks the sandbox for its own health check only when its package says it has one (decision 0013 point 19)', async () => {
    const asked: string[] = []
    const sandbox = { ...noSandbox, health: async (name: string) => (asked.push(name), { ok: false, note: 'The forecast service is down' }) }
    const withCheck = untrustedPluginOf({ name: 'weather', version: '1.0.0', manifest: SandboxPackageFile.parse(file({ health: true })), createdAt: new Date() }, sandbox)
    expect(await withCheck.health!(as(), new AbortController().signal)).toEqual({ ok: false, note: 'The forecast service is down' })
    expect(asked).toEqual(['weather'])
    expect(untrustedPluginOf({ name: 'weather', version: '1.0.0', manifest: SandboxPackageFile.parse(file()), createdAt: new Date() }, sandbox).health).toBeUndefined()
    expect(SandboxPackageFile.safeParse(file({ health: 'yes' })).success).toBe(false)
  })

  it('hears the events of its on list in their ids view, posted to its sandbox, with the subscribe capability (decision 0014)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    const v2 = (on: string[]) => file({ on, capabilities: declared({ subscribe: {} }) })
    // Each event a line of the consent; an event heard immediately only is refused, as is hearing without the capability.
    const consent = await checkSandboxPackage(as(), v2(['media.file.deleted', 'entries.entry.published']))
    expect(consent.on).toEqual(['media.file.deleted', 'entries.entry.published'])
    expect(consent.consent.capabilities.find(item => item.name === 'subscribe')?.lines).toEqual(expect.arrayContaining(['hears media.file.deleted', 'hears entries.entry.published']))
    await expect(checkSandboxPackage(as(), v2(['errors.error.reported']))).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(checkSandboxPackage(as(), file({ on: ['media.file.deleted'] }))).rejects.toMatchObject({ code: 'VALIDATION' })

    await installSandboxPackage(as(), { file: v2(['media.file.deleted', 'entries.entry.published']), confirm: 'weather' })
    const heard: { name: string, payload: unknown }[] = []
    const sandbox = { ...noSandbox, event: async (_plugin: string, name: string, payload: unknown) => void heard.push({ name, payload }) }
    setUntrustedPlugins((await listUntrustedPluginRows(test)).map(row => untrustedPluginOf(row, sandbox)))
    await refreshPluginSwitch(test)
    await switchOn()
    await test.owner.delete(tables.queueOutbox)
    // A deleted file's event, from a context whose files say the file's address.
    const withFiles = Object.create(as(), { files: { value: { url: (key: string) => `/uploads/${key}` } } }) as ServiceContext
    await inTransaction(withFiles, tx => mediaFilesDeleted(tx, ['photos/beach.jpg']))
    for (let round = 0; round < 4 && (await runQueuedJobs(as())).length; round++);
    // Its ids view: which event, about what, when and who caused it; never its data (the file's address).
    expect(heard).toEqual([{ name: 'media.file.deleted', payload: expect.objectContaining({ name: 'media.file.deleted', data: null, subject: expect.objectContaining({ id: expect.any(String) }) }) }])

    // An entry's events only for a collection with a public API.
    const before = listCollections()
    registerCollections([probePosts])
    try {
      heard.length = 0
      const plugin = installedPlugins().find(candidate => candidate.name === 'weather')!
      const on = plugin.on!['entries.entry.published'] as (ctx: ServiceContext, event: unknown) => Promise<void>
      await on(as(), { name: 'entries.entry.published', subject: { type: probePosts.slug, id: 'e1' }, data: null })
      await on(as(), { name: 'entries.entry.published', subject: { type: 'not-public', id: 'e2' }, data: null })
      // A collection SHADE doesn't know is not public.
      expect(heard.map(event => (event.payload as { subject: { id: string } }).subject.id)).toEqual(['e1'])
    } finally {
      clearCollections()
      registerCollections(before)
    }
  })

  it('shows its schedules on the consent, asks again for a new or changed one, and runs each in its sandbox (decision 0011 point 20)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    const hourly = { schedules: [{ name: 'refresh', intervalMinutes: 60 }], capabilities: declared({ schedule: {} }) }
    // A schedule needs the schedule capability declared, as a route needs http.
    await expect(checkSandboxPackage(as(), file({ schedules: hourly.schedules }))).rejects.toMatchObject({ code: 'VALIDATION' })
    const consent = await checkSandboxPackage(as(), file(hourly))
    expect(consent.consent.capabilities.find(item => item.name === 'schedule')).toMatchObject({ need: 'required', lines: ['refresh (every 3600 s)'], refusal: null })
    // At upload too: a cron that can run every 10 minutes is refused.
    await expect(checkSandboxPackage(as(), file({ ...hourly, schedules: [{ name: 'refresh', cron: '*/10 * * * *' }] }))).rejects.toMatchObject({ code: 'VALIDATION' })
    await installSandboxPackage(as(), { file: file(hourly), confirm: 'weather' })
    // The same schedule asks nothing again; a new one, or one that runs more often, does.
    expect(await checkSandboxPackage(as(), file({ ...hourly, version: '1.0.1' }))).toMatchObject({ asksForMore: false })
    expect(await checkSandboxPackage(as(), file({ ...hourly, schedules: [{ name: 'refresh', intervalMinutes: 15 }] }))).toMatchObject({ asksForMore: true })
    expect(await checkSandboxPackage(as(), file({ ...hourly, schedules: [...hourly.schedules, { name: 'report', cron: '0 3 * * *' }] }))).toMatchObject({ asksForMore: true })

    // In the catalog with its schedule, as a trusted plugin's; each run is a call into its sandbox.
    const asked: string[] = []
    const sandbox = { ...noSandbox, schedule: async (plugin: string, name: string) => void asked.push(`${plugin} ${name}`) }
    setUntrustedPlugins((await listUntrustedPluginRows(test)).map(row => untrustedPluginOf(row, sandbox)))
    await switchOn()
    const plugin = installedPlugins().find(candidate => candidate.name === 'weather')!
    await plugin.schedules![0]!.run(as(), new AbortController().signal)
    expect(asked).toEqual(['weather refresh'])
  })

  it('refuses more than 5 schedules at the loader too, the second wall (decision 0011 point 20)', async () => {
    const many = Array.from({ length: 6 }, (_, index) => ({ name: `run-${index}`, intervalMs: 3_600_000, run: async () => {} }))
    const plugin = { ...untrustedPluginOf({ name: 'weather', version: '1.0.0', manifest: SandboxPackageFile.parse(file({ capabilities: declared({ schedule: {} }) })), createdAt: new Date() }, noSandbox), schedules: many }
    expect(() => setUntrustedPlugins([plugin])).toThrow('at most 5 schedules')
  })

  it('skips a run while its optional schedule capability is off (decision 0011)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    const optional = file({ schedules: [{ name: 'refresh', intervalMinutes: 60 }], capabilities: declared({ schedule: { need: 'optional' } }) })
    await installSandboxPackage(as(), { file: optional, confirm: 'weather' })
    const asked: string[] = []
    const sandbox = { ...noSandbox, schedule: async (plugin: string, name: string) => void asked.push(`${plugin} ${name}`) }
    setUntrustedPlugins((await listUntrustedPluginRows(test)).map(row => untrustedPluginOf(row, sandbox)))
    await switchOn()
    const run = installedPlugins().find(candidate => candidate.name === 'weather')!.schedules![0]!.run
    // Off unless the admin switched it on at install.
    await run(as(), new AbortController().signal)
    expect(asked).toEqual([])
  })
})
