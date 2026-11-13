// Every feature's manifest part, as the API loads them (decision 0004).
import '../../../../exports/manifest-parts.ts'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { forPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { pluginActor } from '../../../../kernel/actor.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { eq } from 'drizzle-orm'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { can, resetPermissions } from '../../../../kernel/permissions.ts'
import { definePlugin, isPluginOn, loadPlugins, setPluginSwitch } from '../../../../kernel/plugins/index.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { getPluginSettings, listEnabledPlugins, listPlugins, readPluginSettings, refreshPluginSwitch, updatePluginSettings } from '../../../../features/plugin-manager/server/plugins.ts'
import { setPluginEnabled, uninstallPlugin } from '../../../../features/plugin-manager/server/turn-off.ts'
import { removePluginPackage } from '../../../../features/plugin-manager/server/packages.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const billing = definePlugin({
  name: 'billing',
  version: '1.0.0',
  description: 'Sends invoices.',
  settings: {
    fields: [
      { kind: 'text', name: 'apiKey', label: 'API key', required: true },
      { kind: 'select', name: 'mode', label: 'Mode', options: [{ label: 'Test', value: 'test' }, { label: 'Live', value: 'live' }], defaultValue: 'test' },
      { kind: 'number', name: 'days', label: 'Days to pay', defaultValue: 14 },
      { kind: 'toggle', name: 'remind', label: 'Send reminders' },
      { kind: 'emails', name: 'notify', label: 'Who hears of a payment' }
    ],
    secrets: ['apiKey']
  },
  permissions: { actions: ['billing.read' as never] }
})
const shop = definePlugin({ name: 'shop', version: '1.0.0', description: 'Sells things.', requires: { billing: '^1.0.0' } })

describe.skipIf(!TEST_DATABASE_URL)('plugin switch and settings', () => {
  let test: TestDatabase
  let rebuilds: string[]
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([billing, shop], { db: test.db, migrate: false, pluginsDir: '.' })
  })
  afterAll(async () => {
    setPluginSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    rebuilds = []
    await test.db.delete(tables.plugins)
    await refreshPluginSwitch(test.db)
  })
  afterEach(() => setPluginSwitch([], []))

  const admin = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: reason => void rebuilds.push(reason), flush: async () => {} },
    hooks: noopHooks,
    vault
  })

  it('lists the catalog: off, with settings to fill in', async () => {
    const [first, second] = await listPlugins(admin())
    expect(first).toMatchObject({ name: 'billing', enabled: false, needsSetup: true, settings: { secrets: { apiKey: false } } })
    // Never saved: the form shows what applies, each field's default (else its empty value), never the secret.
    expect(first!.settings!.values).toEqual({ mode: 'test', days: 14, remind: false, notify: [] })
    expect(second).toMatchObject({ name: 'shop', enabled: false, needsSetup: false, requires: ['billing'] })
    expect(isPluginOn('billing')).toBe(false)
    // Off: its actions are refused, even for admins.
    expect(can({ role: 'admin' }, 'billing.read' as never)).toBe(false)
  })

  it('keeps secrets encrypted and never sends them back', async () => {
    await expect(setPluginEnabled(admin(), 'billing', { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    const saved = await updatePluginSettings(admin(), 'billing', { values: { apiKey: 'live_abc123', mode: 'live' } })
    expect(saved).toMatchObject({ needsSetup: false, settings: { values: { mode: 'live' }, secrets: { apiKey: true } } })
    expect(JSON.stringify(saved)).not.toContain('live_abc123')

    const [row] = await test.db.select().from(tables.plugins)
    expect(JSON.stringify(row)).not.toContain('live_abc123')
    expect(await readPluginSettings(admin(), 'billing')).toEqual({ apiKey: 'live_abc123', mode: 'live', days: 14, remind: false, notify: [] })
    // A plugin's code (ctx.plugin) gets its own settings only (decision 0009).
    expect(await getPluginSettings(forPlugin(admin(), 'billing'), 'billing')).toMatchObject({ apiKey: 'live_abc123' })
    await expect(getPluginSettings(forPlugin(admin(), 'snooper'), 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // The plugin is the one core made the context for, never the ctx.plugin its code set itself (decision 0008).
    const snooper = forPlugin(admin(), 'snooper')
    await expect(getPluginSettings(Object.create(snooper, { plugin: { value: 'billing' } }), 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getPluginSettings(Object.create(snooper, { plugin: { value: undefined } }), 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Nor a context its code copied or built: a spread names any plugin, leaves the name out, or is just db and vault.
    await expect(getPluginSettings({ ...snooper, plugin: 'billing' }, 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getPluginSettings({ ...snooper, plugin: undefined }, 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getPluginSettings({ db: snooper.db, vault: snooper.vault }, 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getPluginSettings(admin(), 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A context core derived from the plugin's (its own database handle, as in a transaction) is still the plugin's.
    expect(await getPluginSettings(Object.create(forPlugin(admin(), 'billing'), { db: { value: test.db } }), 'billing')).toMatchObject({ apiKey: 'live_abc123' })

    // Leaving a secret out keeps it; invalid values are refused.
    await updatePluginSettings(admin(), 'billing', { values: { mode: 'test' } })
    expect(await readPluginSettings(admin(), 'billing')).toEqual({ apiKey: 'live_abc123', mode: 'test', days: 14, remind: false, notify: [] })
    await expect(updatePluginSettings(admin(), 'billing', { values: { mode: 'sometimes' } })).rejects.toMatchObject({ code: 'VALIDATION' })

    // After an APP_SECRET change the secret reads as missing instead of throwing (architecture review, bug 6).
    const otherVault = { db: test.db, vault: createVault('another-secret-that-is-long-enough-to-use') }
    expect(await readPluginSettings(otherVault, 'billing')).toEqual({ apiKey: null, mode: 'test', days: 14, remind: false, notify: [] })
  })

  it('refuses settings saved from a form loaded before someone else saved them (the concurrency pass)', async () => {
    // Two admins open the settings: never saved yet.
    const [opened] = await listPlugins(admin())
    const base = opened!.settings!.updatedAt
    expect(base).toBeNull()
    const saved = await updatePluginSettings(admin(), 'billing', { values: { ...opened!.settings!.values, days: 30 }, baseUpdatedAt: base })
    expect(saved.settings!.updatedAt).toEqual(expect.any(String))
    // The second form still has 14 days: its save of the mode would put them back. Refused, and the 30 days stay.
    await expect(updatePluginSettings(admin(), 'billing', { values: { ...opened!.settings!.values, mode: 'live' }, baseUpdatedAt: base }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect(await readPluginSettings(admin(), 'billing')).toMatchObject({ mode: 'test', days: 30 })
    // From the settings as they are now, it saves.
    await updatePluginSettings(admin(), 'billing', { values: { ...saved.settings!.values, mode: 'live' }, baseUpdatedAt: saved.settings!.updatedAt })
    expect(await readPluginSettings(admin(), 'billing')).toMatchObject({ mode: 'live', days: 30 })
  })

  it('switches plugins on and off in the order their requirements allow', async () => {
    await updatePluginSettings(admin(), 'billing', { values: { apiKey: 'key' } })
    await expect(setPluginEnabled(admin(), 'shop', { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })

    expect(await setPluginEnabled(admin(), 'billing', { enabled: true })).toMatchObject({ enabled: true })
    expect(isPluginOn('billing')).toBe(true)
    expect(can({ role: 'admin' }, 'billing.read' as never)).toBe(true)
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    expect(await listEnabledPlugins(admin())).toEqual(['billing', 'shop'])

    // A plugin that others need stays on, and so do its required settings; the refusal names who needs it.
    await expect(setPluginEnabled(admin(), 'billing', { enabled: false })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('"shop" need "billing"') })
    await expect(updatePluginSettings(admin(), 'billing', { values: { apiKey: null } })).rejects.toMatchObject({ code: 'VALIDATION' })

    await setPluginEnabled(admin(), 'shop', { enabled: false })
    await setPluginEnabled(admin(), 'billing', { enabled: false })
    expect(isPluginOn('billing')).toBe(false)

    const audit = await test.db.select({ action: tables.auditLog.action, targetId: tables.auditLog.targetId }).from(tables.auditLog)
    expect(audit.filter(entry => entry.action.startsWith('plugins.enable') || entry.action.startsWith('plugins.disable')).map(entry => `${entry.action} ${entry.targetId}`))
      .toEqual(['plugins.enable billing', 'plugins.enable shop', 'plugins.disable shop', 'plugins.disable billing'])
  })

  it('counts a plugin as off while a plugin it requires is off, and never uninstalls or removes what a plugin that is on needs (decision 0009)', async () => {
    await updatePluginSettings(admin(), 'billing', { values: { apiKey: 'key' } })
    await setPluginEnabled(admin(), 'billing', { enabled: true })
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    expect(isPluginOn('shop')).toBe(true)

    // The switch row says billing is off (another process, a hand-edited row): shop is off too, whatever its own row says.
    await test.db.update(tables.plugins).set({ enabled: false }).where(eq(tables.plugins.name, 'billing'))
    await refreshPluginSwitch(test.db)
    expect(isPluginOn('billing')).toBe(false)
    expect(isPluginOn('shop')).toBe(false)
    // The admin's switch says so too.
    expect(await listEnabledPlugins(admin())).toEqual([])

    // Uninstalling or removing billing while shop is on is refused, naming shop; nothing is removed.
    await expect(uninstallPlugin(admin(), 'billing', { confirm: 'billing' })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('"shop" need "billing"') })
    await expect(removePluginPackage(admin(), 'billing')).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('"shop" need "billing"') })
    expect((await test.db.select().from(tables.plugins).where(eq(tables.plugins.name, 'billing'))).length).toBe(1)

    await setPluginEnabled(admin(), 'shop', { enabled: false })
    // With shop off, billing may go; the uninstall names shop, whose use of billing's data goes with it.
    expect((await listPlugins(admin())).find(plugin => plugin.name === 'billing')).toMatchObject({ requiredBy: [], builtOnBy: ['shop'] })
    await expect(uninstallPlugin(admin(), 'billing', { confirm: 'billing' })).resolves.toMatchObject({ plugin: 'billing' })
  })

  it('leaves plugin management to admins', async () => {
    const editor = admin('editor')
    await expect(listPlugins(editor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(setPluginEnabled(editor, 'shop', { enabled: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await listEnabledPlugins(editor)).toEqual([])
    // A plugin acting as itself is nobody signed in (decision 0008).
    await expect(listEnabledPlugins(Object.create(editor, { actor: { value: pluginActor('shop') } }) as ServiceContext)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(setPluginEnabled(admin(), 'nope', { enabled: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('gives a plugin its settings as its fields define them: defaults filled in, addresses checked (review plugins 4)', async () => {
    const own = () => getPluginSettings(forPlugin(admin(), 'billing'), 'billing')
    await test.db.update(tables.plugins).set({ settings: {} }).where(eq(tables.plugins.name, 'billing'))
    expect(await own()).toMatchObject({ mode: 'test', days: 14, remind: false, notify: [] })
    await updatePluginSettings(admin(), 'billing', { values: { mode: 'live', notify: [' Ann@Example.org ', 'ann@example.org', 'bob@example.org'] } })
    expect(await own()).toMatchObject({ mode: 'live', notify: ['ann@example.org', 'bob@example.org'] })
    await expect(updatePluginSettings(admin(), 'billing', { values: { notify: ['not an address'] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A stored value that no longer fits its field (a kind that changed) reads as the field's default.
    await test.db.update(tables.plugins).set({ settings: { days: 'soon', mode: 'never' } }).where(eq(tables.plugins.name, 'billing'))
    expect(await own()).toMatchObject({ days: 14, mode: 'test' })
  })
})
