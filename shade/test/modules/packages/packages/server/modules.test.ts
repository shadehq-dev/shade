// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../../../exports/manifest-parts.ts'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { forModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { moduleActor } from '../../../../../kernel/actor.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { eq } from 'drizzle-orm'
import { can, resetPermissions } from '../../../../../kernel/permissions.ts'
import { defineModule, isInstalledModuleOn, loadModules, setInstalledModuleSwitch } from '../../../../../kernel/modules/index.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { getModuleSettings, listEnabledModules, listInstalledModules, moduleNamed, readModuleSettings, refreshInstalledModuleSwitch, updateModuleSettings } from '../../../../../modules/packages/packages/server/modules.ts'
import { setModuleEnabled, uninstallModule } from '../../../../../modules/packages/packages/server/turn-off.ts'
import { removeModulePackage } from '../../../../../modules/packages/packages/server/packages.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

const billing = defineModule({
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
  permissions: { actions: { 'billing.read': [] } as never }
})
const shop = defineModule({ name: 'shop', version: '1.0.0', description: 'Sells things.', requires: { billing: '^1.0.0' } })

describe('plugin switch and settings', () => {
  let test: TestDatabase
  let rebuilds: string[]
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([billing, shop], { db: test.db, migrate: false, modulesDir: '.' })
  })
  afterAll(async () => {
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    rebuilds = []
    await test.owner.delete(tables.modules)
    await refreshInstalledModuleSwitch(test)
  })
  afterEach(() => setInstalledModuleSwitch([], []))

  const admin = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, {
    actor: testActor(role),
    rebuild: { request: reason => void rebuilds.push(reason), flush: async () => {} },
    vault
  })

  it('finds an installed plugin by name and says NOT_FOUND for any other', () => {
    expect(moduleNamed('billing').name).toBe('billing')
    expect(() => moduleNamed('missing')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }))
  })

  it('lists the catalog: off, with settings to fill in', async () => {
    const [first, second] = await listInstalledModules(admin())
    expect(first).toMatchObject({ name: 'billing', enabled: false, needsSetup: true, settings: { secrets: { apiKey: false } } })
    // Never saved: the form shows what applies, each field's default (else its empty value), never the secret.
    expect(first!.settings!.values).toEqual({ mode: 'test', days: 14, remind: false, notify: [] })
    expect(second).toMatchObject({ name: 'shop', enabled: false, needsSetup: false, requires: ['billing'] })
    expect(isInstalledModuleOn('billing')).toBe(false)
    // Off: its actions are refused, even for admins.
    expect(can({ role: 'admin' }, 'billing.read' as never)).toBe(false)
  })

  it('keeps secrets encrypted and never sends them back', async () => {
    await expect(setModuleEnabled(admin(), 'billing', { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    const saved = await updateModuleSettings(admin(), 'billing', { values: { apiKey: 'live_abc123', mode: 'live' } })
    expect(saved).toMatchObject({ needsSetup: false, settings: { values: { mode: 'live' }, secrets: { apiKey: true } } })
    expect(JSON.stringify(saved)).not.toContain('live_abc123')

    const [row] = await test.owner.select().from(tables.modules)
    expect(JSON.stringify(row)).not.toContain('live_abc123')
    expect(await readModuleSettings(admin(), 'billing')).toEqual({ apiKey: 'live_abc123', mode: 'live', days: 14, remind: false, notify: [] })
    // A module's code (ctx.plugin) gets its own settings only (decision 0012).
    expect(await getModuleSettings(forModule(admin(), 'billing'), 'billing')).toMatchObject({ apiKey: 'live_abc123' })
    await expect(getModuleSettings(forModule(admin(), 'snooper'), 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // The module is the one core made the context for, never the ctx.plugin its code set itself (decision 0011).
    const snooper = forModule(admin(), 'snooper')
    await expect(getModuleSettings(Object.create(snooper, { plugin: { value: 'billing' } }), 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getModuleSettings(Object.create(snooper, { plugin: { value: undefined } }), 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Nor a context its code copied or built: a spread names any module, leaves the name out, or is just db and vault.
    await expect(getModuleSettings({ ...snooper, plugin: 'billing' }, 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getModuleSettings({ ...snooper, plugin: undefined }, 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getModuleSettings({ db: snooper.db, vault: snooper.vault }, 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getModuleSettings(admin(), 'billing')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A context core derived from the module's (its own database handle, as in a transaction) is still the module's.
    expect(await getModuleSettings(Object.create(forModule(admin(), 'billing'), { db: { value: test.db } }), 'billing')).toMatchObject({ apiKey: 'live_abc123' })

    // Leaving a secret out keeps it; invalid values are refused.
    await updateModuleSettings(admin(), 'billing', { values: { mode: 'test' } })
    expect(await readModuleSettings(admin(), 'billing')).toEqual({ apiKey: 'live_abc123', mode: 'test', days: 14, remind: false, notify: [] })
    await expect(updateModuleSettings(admin(), 'billing', { values: { mode: 'sometimes' } })).rejects.toMatchObject({ code: 'VALIDATION' })

    // After an APP_SECRET change the secret reads as missing instead of throwing (architecture review, bug 6).
    const otherVault = { db: test.db, vault: createVault('another-secret-that-is-long-enough-to-use') }
    expect(await readModuleSettings(otherVault, 'billing')).toEqual({ apiKey: null, mode: 'test', days: 14, remind: false, notify: [] })
  })

  it('refuses settings saved from a form loaded before someone else saved them (the concurrency pass)', async () => {
    // Two admins open the settings: never saved yet.
    const [opened] = await listInstalledModules(admin())
    const base = opened!.settings!.updatedAt
    expect(base).toBeNull()
    const saved = await updateModuleSettings(admin(), 'billing', { values: { ...opened!.settings!.values, days: 30 }, baseUpdatedAt: base })
    expect(saved.settings!.updatedAt).toEqual(expect.any(String))
    // The second form still has 14 days: its save of the mode would put them back. Refused, and the 30 days stay.
    await expect(updateModuleSettings(admin(), 'billing', { values: { ...opened!.settings!.values, mode: 'live' }, baseUpdatedAt: base }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect(await readModuleSettings(admin(), 'billing')).toMatchObject({ mode: 'test', days: 30 })
    // From the settings as they are now, it saves.
    await updateModuleSettings(admin(), 'billing', { values: { ...saved.settings!.values, mode: 'live' }, baseUpdatedAt: saved.settings!.updatedAt })
    expect(await readModuleSettings(admin(), 'billing')).toMatchObject({ mode: 'live', days: 30 })
  })

  it('switches modules on and off in the order their requirements allow', async () => {
    await updateModuleSettings(admin(), 'billing', { values: { apiKey: 'key' } })
    await expect(setModuleEnabled(admin(), 'shop', { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })

    expect(await setModuleEnabled(admin(), 'billing', { enabled: true })).toMatchObject({ enabled: true })
    expect(isInstalledModuleOn('billing')).toBe(true)
    expect(can({ role: 'admin' }, 'billing.read' as never)).toBe(true)
    await setModuleEnabled(admin(), 'shop', { enabled: true })
    expect(await listEnabledModules(admin())).toEqual(['billing', 'shop'])

    // A module that others need stays on, and so do its required settings; the refusal names who needs it.
    await expect(setModuleEnabled(admin(), 'billing', { enabled: false })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('"shop" need "billing"') })
    await expect(updateModuleSettings(admin(), 'billing', { values: { apiKey: null } })).rejects.toMatchObject({ code: 'VALIDATION' })

    await setModuleEnabled(admin(), 'shop', { enabled: false })
    await setModuleEnabled(admin(), 'billing', { enabled: false })
    expect(isInstalledModuleOn('billing')).toBe(false)

    const audit = await test.owner.select({ action: tables.auditLog.action, targetId: tables.auditLog.targetId }).from(tables.auditLog)
    expect(audit.filter(entry => entry.action.startsWith('packages.enable') || entry.action.startsWith('packages.disable')).map(entry => `${entry.action} ${entry.targetId}`))
      .toEqual(['packages.enable billing', 'packages.enable shop', 'packages.disable shop', 'packages.disable billing'])
  })

  it('counts a module as off while a module it requires is off, and never uninstalls or removes what a module that is on needs (decision 0012)', async () => {
    await updateModuleSettings(admin(), 'billing', { values: { apiKey: 'key' } })
    await setModuleEnabled(admin(), 'billing', { enabled: true })
    await setModuleEnabled(admin(), 'shop', { enabled: true })
    expect(isInstalledModuleOn('shop')).toBe(true)

    // The switch row says billing is off (another process, a hand-edited row): shop is off too, whatever its own row says.
    await test.owner.update(tables.modules).set({ enabled: false }).where(eq(tables.modules.name, 'billing'))
    await refreshInstalledModuleSwitch(test)
    expect(isInstalledModuleOn('billing')).toBe(false)
    expect(isInstalledModuleOn('shop')).toBe(false)
    // The admin's switch says so too.
    expect(await listEnabledModules(admin())).toEqual([])

    // Uninstalling or removing billing while shop is on is refused, naming shop; nothing is removed.
    await expect(uninstallModule(admin(), 'billing', { confirm: 'billing' })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('"shop" need "billing"') })
    await expect(removeModulePackage(admin(), 'billing')).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('"shop" need "billing"') })
    expect((await test.owner.select().from(tables.modules).where(eq(tables.modules.name, 'billing'))).length).toBe(1)

    await setModuleEnabled(admin(), 'shop', { enabled: false })
    // With shop off, billing may go; the uninstall names shop, whose use of billing's data goes with it.
    expect((await listInstalledModules(admin())).find(plugin => plugin.name === 'billing')).toMatchObject({ requiredBy: [], builtOnBy: ['shop'] })
    await expect(uninstallModule(admin(), 'billing', { confirm: 'billing' })).resolves.toMatchObject({ plugin: 'billing' })
  })

  it('leaves plugin management to admins', async () => {
    const editor = admin('editor')
    await expect(listInstalledModules(editor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(setModuleEnabled(editor, 'shop', { enabled: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await listEnabledModules(editor)).toEqual([])
    // A module acting as itself is nobody signed in (decision 0011).
    await expect(listEnabledModules(Object.create(editor, { actor: { value: moduleActor('shop') } }) as ServiceContext)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(setModuleEnabled(admin(), 'nope', { enabled: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('gives a module its settings as its fields define them: defaults filled in, addresses checked (review modules 4)', async () => {
    const own = () => getModuleSettings(forModule(admin(), 'billing'), 'billing')
    await test.owner.update(tables.modules).set({ settings: {} }).where(eq(tables.modules.name, 'billing'))
    expect(await own()).toMatchObject({ mode: 'test', days: 14, remind: false, notify: [] })
    await updateModuleSettings(admin(), 'billing', { values: { mode: 'live', notify: [' Ann@Example.org ', 'ann@example.org', 'bob@example.org'] } })
    expect(await own()).toMatchObject({ mode: 'live', notify: ['ann@example.org', 'bob@example.org'] })
    await expect(updateModuleSettings(admin(), 'billing', { values: { notify: ['not an address'] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A stored value that no longer fits its field (a kind that changed) reads as the field's default.
    await test.owner.update(tables.modules).set({ settings: { days: 'soon', mode: 'never' } }).where(eq(tables.modules.name, 'billing'))
    expect(await own()).toMatchObject({ days: 14, mode: 'test' })
  })
})
