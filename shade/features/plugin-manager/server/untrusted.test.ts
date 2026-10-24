// Every feature's manifest part, as the API loads them (decision 0004).
import '../../../exports/manifest-parts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../kernel/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing'
import { noopHooks } from '../../../kernel/hooks'
import { resetPermissions } from '../../../kernel/permissions'
import { installedPlugins, definePlugin, isUntrustedPlugin, loadPlugins, setPluginSwitch, setUntrustedPlugins } from '../../../kernel/plugins'
import { createVault } from '../../../kernel/vault'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { SandboxPackageFile } from '../shared/untrusted'
import { clearCollections, listCollections, registerCollections } from '../../entries/shared'
import { probePages, probePosts } from '../../../kernel/plugins/fixtures/entry-probe/shared/collections'
import { getSwitches, listPlugins, refreshPluginSwitch, updatePluginSettings } from './plugins'
import { setPluginEnabled, uninstallPlugin } from './turn-off'
import {
  checkSandboxPackage,
  exportUntrustedPluginData,
  getUntrustedPluginSettings,
  installSandboxPackage,
  listUntrustedPluginRows,
  removeUntrustedPlugin,
  sandboxCall,
  stopUntrustedPlugin,
  updateUntrustedPluginSettings,
  untrustedPluginOf,
  untrustedPluginsVersion
} from './untrusted'
import { generatePluginKeys, signPluginFile } from './signatures'
import { getBlock } from '../../../blocks/registry'
import { listBlockTypes } from '../../../blocks/service'
import { publicBlockTemplates } from '../../publishing/server/public'
import { getUntrustedPluginPage, listUntrustedPluginPages, saveUntrustedPluginPage } from './plugin-pages'

const builtIn = definePlugin({
  name: 'billing',
  version: '1.0.0',
  description: 'Sends invoices.',
  // Read models (decision 0013), which core serves under the plugin's prefix: /api/v1/content/billing/…
  read: {
    routes: [
      { path: '/invoices', summary: 'Its query back', handler: async (_ctx, request) => ({ query: request.query }) },
      { path: '/invoices.css', summary: 'A stylesheet', handler: async () => new Response('.x{}', { headers: { 'content-type': 'text/css' } }) }
    ]
  }
})

const file = (changes: Record<string, unknown> = {}) => ({
  format: 1,
  name: 'weather',
  version: '1.0.0',
  description: 'Shows the forecast.',
  capabilities: ['network:request'],
  network: { hosts: ['api.open-meteo.com'] },
  settings: { fields: [{ kind: 'text', name: 'apiKey', label: 'API key', required: true }, { kind: 'text', name: 'city', label: 'City' }], secrets: ['apiKey'] },
  routes: [{ method: 'GET', path: '/forecast', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000 } }],
  hooks: ['onPublish'],
  code: 'export default { fetch() { return new Response("{}") } }',
  ...changes
})

const noSandbox = { route: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), hook: async () => {}, health: async () => ({ ok: true }) }

describe('the plugin file', () => {
  it('accepts a complete file', () => {
    expect(SandboxPackageFile.safeParse(file()).success).toBe(true)
  })

  it('refuses what a sandboxed plugin may not have', () => {
    const issues = (changes: Record<string, unknown>) => SandboxPackageFile.safeParse(file(changes)).error?.issues.map(issue => issue.message) ?? []
    expect(issues({ routes: [{ method: 'GET', path: '/x', auth: 'public' }] })).toContain('A public route needs a rate limit')
    expect(issues({ network: undefined })).toContain('network:request needs the hosts it may call')
    expect(issues({ capabilities: [] })).toContain('Hosts are listed but network:request is not asked for')
    expect(issues({ capabilities: ['network:request', 'users:read'] }).length).toBeGreaterThan(0)
    expect(issues({ hooks: ['onEntrySave'] }).length).toBeGreaterThan(0)
    expect(issues({ settings: { fields: [{ kind: 'image', name: 'logo', label: 'Logo' }], secrets: [] } }).length).toBeGreaterThan(0)
    expect(issues({ name: 'Weather App' })).toContain('Use lowercase letters, digits and dashes')
    expect(issues({ extra: true }).length).toBeGreaterThan(0)
  })
})

describe.skipIf(!TEST_DATABASE_URL)('uploaded plugins', () => {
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
    await test.db.delete(tables.untrustedPlugins)
    // kv is every plugin's table, kept apart from the untrusted plugins' rows (decision 0010 point 18).
    await test.db.delete(tables.pluginKvData)
    await test.db.delete(tables.plugins)
    await test.db.delete(tables.untrustedPluginSettings)
  })

  const as = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault,
    trustedPluginKeys: [{ name: 'rg-digital', publicKey: keys.publicKey }]
  })

  /** What the API does after a change: the untrusted plugins join the catalog. */
  async function reload() {
    setUntrustedPlugins((await listUntrustedPluginRows(test.db)).map(row => untrustedPluginOf(row, noSandbox)))
    await refreshPluginSwitch(test.db)
  }

  it('refuses uploads until an admin allows them', async () => {
    await expect(checkSandboxPackage(as(), file())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateUntrustedPluginSettings(as('editor'), { allowUntrusted: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    expect(await checkSandboxPackage(as(), file())).toMatchObject({ name: 'weather', capabilities: ['network:request'], hosts: ['api.open-meteo.com'], installed: null, asksForMore: true })
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.map(entry => entry.action)).toContain('plugins.uploads')
  })

  it('installs after the typed consent, switched off, in the catalog', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await expect(installSandboxPackage(as(), { file: file(), confirmName: 'wether' })).rejects.toMatchObject({ code: 'VALIDATION' })
    const before = await untrustedPluginsVersion(test.db)
    await installSandboxPackage(as(), { file: file(), confirmName: 'weather' })
    expect(await untrustedPluginsVersion(test.db)).not.toBe(before)
    await reload()

    expect(isUntrustedPlugin('weather')).toBe(true)
    const listed = (await listPlugins(as())).find(plugin => plugin.name === 'weather')
    expect(listed).toMatchObject({ enabled: false, needsSetup: true, untrusted: { capabilities: ['network:request'], hosts: ['api.open-meteo.com'] } })
    // The admin's switch knows it, off (cleanup step 6: one switch for every kind of plugin).
    expect(await getSwitches(as())).toMatchObject({ known: expect.arrayContaining(['weather']), plugins: expect.not.arrayContaining(['weather']) })
    // It is switched and set up like any other plugin.
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    await setPluginEnabled(as(), 'weather', { enabled: true })
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')?.enabled).toBe(true)
    expect((await getSwitches(as())).plugins).toContain('weather')
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.find(entry => entry.action === 'plugins.install')?.meta).toMatchObject({ version: '1.0.0', capabilities: ['network:request'], hosts: ['api.open-meteo.com'] })
  })

  it('adds its blocks built from existing blocks: for editors and the site while it is on (decision 0007)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    const withBlock = file({
      blocks: [{
        name: 'forecast-card',
        label: 'Forecast card',
        fields: [{ kind: 'text', name: 'city', label: 'City', required: true }],
        template: [{ id: 'c', type: 'cta', variant: 'card', props: { headline: 'Weather in {{city}}', body: '', primaryLabel: 'See more', primaryLink: null, secondaryLabel: '', secondaryLink: null } }]
      }]
    })
    expect(await checkSandboxPackage(as(), withBlock)).toMatchObject({ blocks: ['Forecast card'], asksForMore: true })
    // A template that is not made of built-in blocks is refused on upload.
    const bad = file({ blocks: [{ name: 'bad', label: 'Bad', template: [{ id: 'x', type: 'billing.invoice', props: {} }] }] })
    await expect(checkSandboxPackage(as(), bad)).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'blocks.0.template.0.type' })] })

    await installSandboxPackage(as(), { file: withBlock, confirmName: 'weather' })
    await reload()
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    // Registered while it is off (pages that hold it stay valid), but not offered to editors nor sent to the site.
    expect(getBlock('weather.forecast-card')).toMatchObject({ label: 'Forecast card', template: [expect.objectContaining({ type: 'cta' })] })
    expect((await listBlockTypes(as())).map(block => block.type)).not.toContain('weather.forecast-card')
    expect(publicBlockTemplates()['weather.forecast-card']).toBeUndefined()

    await setPluginEnabled(as(), 'weather', { enabled: true })
    await refreshPluginSwitch(test.db)
    expect((await listBlockTypes(as())).find(block => block.type === 'weather.forecast-card')).toMatchObject({ fields: [{ kind: 'text', name: 'city', required: true }] })
    expect(publicBlockTemplates()['weather.forecast-card']).toEqual([expect.objectContaining({ type: 'cta', props: expect.objectContaining({ headline: 'Weather in {{city}}' }) })])
  })

  it('adds admin pages described with fields, saved into its own storage (decision 0007)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    const withPage = file({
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
    await installSandboxPackage(as(), { file: withPage, confirmName: 'weather' })
    await reload()

    // Listed only while the plugin is on.
    expect(await listUntrustedPluginPages(as())).toEqual([])
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    await setPluginEnabled(as(), 'weather', { enabled: true })
    await refreshPluginSwitch(test.db)
    expect(await listUntrustedPluginPages(as())).toEqual([{ plugin: 'weather', slug: 'stations', title: { en: 'Weather stations', nl: 'Weerstations' }, icon: 'i-lucide-map-pin' }])

    expect(await getUntrustedPluginPage(as(), 'weather', 'stations')).toMatchObject({ values: {}, fields: [{ name: 'station' }, { name: 'refreshMinutes' }] })
    await expect(saveUntrustedPluginPage(as(), 'weather', 'stations', { values: { station: '', refreshMinutes: 1 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const saved = await saveUntrustedPluginPage(as(), 'weather', 'stations', { values: { station: 'De Bilt', refreshMinutes: 15, sneaky: 'dropped' } })
    expect(saved.values).toEqual({ station: 'De Bilt', refreshMinutes: 15 })
    // The plugin reads it from its own kv.
    expect(await sandboxCall({ db: test.db, hooks: noopHooks } as never, 'weather', 'kv.get', { key: 'admin:stations' })).toEqual({ station: 'De Bilt', refreshMinutes: 15 })
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.filter(entry => entry.action === 'plugins.page').at(-1)).toMatchObject({ targetId: 'weather', meta: { page: 'stations' } })

    await expect(getUntrustedPluginPage(as(), 'weather', 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(getUntrustedPluginPage(as('editor'), 'weather', 'stations')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('installs a plugin signed with a trusted key while uploads are off, and warns when an update loses it (decision 0007)', async () => {
    expect(await getUntrustedPluginSettings(as())).toEqual({ allowUntrusted: false, trustedKeys: ['rg-digital'] })
    const signed = signPluginFile(file(), keys.privateKeyPem, 'rg-digital')
    await expect(checkSandboxPackage(as(), file())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await checkSandboxPackage(as(), signed)).toMatchObject({ signature: { status: 'trusted', key: 'rg-digital' }, losesSignature: false })

    // Changed after signing: refused, also when untrusted plugins are allowed.
    await expect(checkSandboxPackage(as(), { ...signed, code: 'export default { fetch() { return new Response("stolen") } }' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Signed by someone this instance does not trust: like unsigned.
    const stranger = signPluginFile(file(), generatePluginKeys().privateKeyPem, 'someone')
    await expect(checkSandboxPackage(as(), stranger)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await installSandboxPackage(as(), { file: signed, confirmName: 'weather' })
    await reload()
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')?.untrusted).toMatchObject({ signedBy: 'rg-digital' })
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.filter(entry => entry.action === 'plugins.install').at(-1)?.meta).toMatchObject({ signedBy: 'rg-digital' })

    // An unsigned update needs untrusted plugins allowed, and the consent says it loses the signature.
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    expect(await checkSandboxPackage(as(), stranger)).toMatchObject({ signature: { status: 'unknown', key: 'someone' }, losesSignature: true })
    expect(await checkSandboxPackage(as(), file({ version: '1.1.0' }))).toMatchObject({ signature: { status: 'unsigned', key: null }, losesSignature: true })
    await installSandboxPackage(as(), { file: file({ version: '1.1.0' }), confirmName: 'weather' })
    await reload()
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')?.untrusted).toMatchObject({ signedBy: null })
  })

  it('is switched off with the reason when the sandbox stops it, and switching it on clears that (decision 0007)', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirmName: 'weather' })
    await reload()
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    await setPluginEnabled(as(), 'weather', { enabled: true })

    const before = await untrustedPluginsVersion(test.db)
    await stopUntrustedPlugin(as(), 'weather', 'it used 90% CPU for a minute (the limit is 50%)')
    // Other processes see the change and reload.
    expect(await untrustedPluginsVersion(test.db)).not.toBe(before)
    await reload()
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')).toMatchObject({
      enabled: false,
      untrusted: { stoppedReason: 'it used 90% CPU for a minute (the limit is 50%)' }
    })
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.find(entry => entry.action === 'plugins.limit')).toMatchObject({ targetId: 'weather', meta: { reason: 'it used 90% CPU for a minute (the limit is 50%)' } })
    expect(audit.map(entry => entry.action)).toContain('plugins.disable')

    await setPluginEnabled(as(), 'weather', { enabled: true })
    await reload()
    expect((await listPlugins(as())).find(plugin => plugin.name === 'weather')).toMatchObject({ enabled: true, untrusted: { stoppedReason: null } })
    await expect(stopUntrustedPlugin(as(), 'nonexistent', 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('asks again when an update asks for more, and keeps the switch and settings', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirmName: 'weather' })
    const same = await checkSandboxPackage(as(), file({ version: '1.0.1' }))
    expect(same).toMatchObject({ installed: { version: '1.0.0' }, asksForMore: false })
    // A new route, a route made public or a new hook is more the plugin can do (second architecture review).
    const limit = { limit: 60, windowMs: 60_000 }
    const routes = [{ method: 'GET', path: '/forecast', auth: 'public', rateLimit: limit }]
    expect(await checkSandboxPackage(as(), file({ routes: [...routes, { method: 'POST', path: '/reset', auth: 'public', rateLimit: limit }] }))).toMatchObject({ asksForMore: true })
    expect(await checkSandboxPackage(as(), file({ hooks: ['onPublish', 'onUnpublish'] }))).toMatchObject({ asksForMore: true })
    expect(await checkSandboxPackage(as(), file({ routes, hooks: [] }))).toMatchObject({ asksForMore: false })
    const more = await checkSandboxPackage(as(), file({ version: '2.0.0', capabilities: ['network:request', 'content:read'] }))
    expect(more).toMatchObject({ asksForMore: true, capabilities: ['content:read', 'network:request'] })
    await installSandboxPackage(as(), { file: file({ version: '2.0.0', capabilities: ['network:request', 'content:read'] }), confirmName: 'weather' })
    const [row] = await listUntrustedPluginRows(test.db)
    expect(row).toMatchObject({ version: '2.0.0' })
  })

  it('refuses the name of a built-in plugin', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await expect(checkSandboxPackage(as(), file({ name: 'billing' }))).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('lets the plugin call only what it was given', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file(), confirmName: 'weather' })
    await reload()
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123', city: 'Utrecht' } })
    const bridge = { db: test.db, vault, hooks: noopHooks } as never

    expect(await sandboxCall(bridge, 'weather', 'kv.get', { key: 'last' })).toBeNull()
    await sandboxCall(bridge, 'weather', 'kv.set', { key: 'last', value: { temp: 12 } })
    await sandboxCall(bridge, 'weather', 'kv.set', { key: 'lastCity', value: 'Utrecht' })
    expect(await sandboxCall(bridge, 'weather', 'kv.get', { key: 'last' })).toEqual({ temp: 12 })
    expect(await sandboxCall(bridge, 'weather', 'kv.list', { prefix: 'last' })).toEqual(['last', 'lastCity'])
    expect(await sandboxCall(bridge, 'weather', 'settings.get')).toEqual({ apiKey: 'k-123', city: 'Utrecht' })

    await expect(sandboxCall(bridge, 'weather', 'content.read', { path: '/billing/invoices' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sandboxCall(bridge, 'weather', 'email.admins', { subject: 'Hi', text: 'Hello' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sandboxCall(bridge, 'weather', 'team.list')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(sandboxCall(bridge, 'weather', 'kv.set', { key: '', value: 1 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sandboxCall(bridge, 'other', 'kv.get', { key: 'last' })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const exported = await exportUntrustedPluginData(as(), 'weather')
    expect(exported).toEqual({ plugin: 'weather', version: '1.0.0', data: { last: { temp: 12 }, lastCity: 'Utrecht' } })
  })

  it('reads a plugin\'s read models by their path under that plugin\'s prefix, with content:read, JSON only', async () => {
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    await installSandboxPackage(as(), { file: file({ capabilities: ['network:request', 'content:read'] }), confirmName: 'weather' })
    await test.db.insert(tables.plugins).values({ name: 'billing', enabled: true })
    await reload()
    const bridge = { db: test.db, vault, hooks: noopHooks } as never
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
    await installSandboxPackage(as(), { file: file(), confirmName: 'weather' })
    await reload()
    await sandboxCall({ db: test.db } as never, 'weather', 'kv.set', { key: 'k', value: 1 })
    await updatePluginSettings(as(), 'weather', { values: { apiKey: 'k-123' } })
    await expect(uninstallPlugin(as(), 'weather', { confirm: 'weather' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(removeUntrustedPlugin(as(), 'weather', { confirmName: 'nope' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await removeUntrustedPlugin(as(), 'weather', { confirmName: 'weather' })
    expect(await test.db.select().from(tables.pluginKvData)).toEqual([])
    expect(await test.db.select().from(tables.plugins)).toEqual([])
    await reload()
    expect(installedPlugins().map(plugin => plugin.name)).toEqual(['billing'])
  })

  it('asks the sandbox for its own health check only when its package says it has one (decision 0010 point 23)', async () => {
    const asked: string[] = []
    const sandbox = { ...noSandbox, health: async (name: string) => (asked.push(name), { ok: false, note: 'The forecast service is down' }) }
    const withCheck = untrustedPluginOf({ name: 'weather', version: '1.0.0', manifest: SandboxPackageFile.parse(file({ health: true })), createdAt: new Date() }, sandbox)
    expect(await withCheck.health!(as(), new AbortController().signal)).toEqual({ ok: false, note: 'The forecast service is down' })
    expect(asked).toEqual(['weather'])
    expect(untrustedPluginOf({ name: 'weather', version: '1.0.0', manifest: SandboxPackageFile.parse(file()), createdAt: new Date() }, sandbox).health).toBeUndefined()
    expect(SandboxPackageFile.safeParse(file({ health: 'yes' })).success).toBe(false)
  })

  it('passes hooks about public content only, with ids rather than content; its page hooks hear entries with an address', async () => {
    // Pages: entries with an address of their own (`linkable`, the website plugin's, decision 0013); posts: public.
    const before = listCollections()
    registerCollections([probePages, probePosts])
    try {
      const heard: unknown[] = []
      const plugin = untrustedPluginOf({ name: 'weather', version: '1.0.0', manifest: SandboxPackageFile.parse(file({ hooks: ['onPublish', 'onEntryPublish'] })), createdAt: new Date() }, { ...noSandbox, hook: async (_name, hook, payload) => void heard.push({ hook, payload }) })
      await plugin.hooks!.onEntryPublish!(as(), { collection: probePages.slug, entry: { id: 'p1', data: { title: 'About', slug: 'about' } } as never })
      await plugin.hooks!.onEntryPublish!(as(), { collection: probePosts.slug, entry: { id: 'e2', data: { title: 'News' } } as never })
      await plugin.hooks!.onEntryPublish!(as(), { collection: 'forms', entry: { id: 'e1' } as never })
      await plugin.hooks!.onEntryPublish!(as(), { collection: 'not-registered', entry: { id: 'e3' } as never })
      expect(heard).toEqual([
        { hook: 'onPublish', payload: { pageId: 'p1', slug: 'about' } },
        { hook: 'onEntryPublish', payload: { collection: probePages.slug, id: 'p1' } },
        { hook: 'onEntryPublish', payload: { collection: probePosts.slug, id: 'e2' } },
        // Forms are public too (the site shows them); a collection SHADE doesn't know is not.
        { hook: 'onEntryPublish', payload: { collection: 'forms', id: 'e1' } }
      ])
    } finally {
      clearCollections()
      registerCollections(before)
    }
  })
})
