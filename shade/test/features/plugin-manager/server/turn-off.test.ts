// Every feature's manifest part, as the API loads them (decision 0004).
import '../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import { definePlugin, loadPlugins, setPluginSwitch } from '../../../../kernel/plugins/index.ts'
import { isPluginOn } from '../../../../kernel/plugins/switch.ts'
import { holdLock } from '../../../testing/locks.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { refreshPluginSwitch, updatePluginSettings } from '../../../../features/plugin-manager/server/plugins.ts'
import { setPluginEnabled, turnOffPlugin } from '../../../../features/plugin-manager/server/turn-off.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * The plugin switch as a hook (decision 0013: plugin-manager → redirects became `onPluginSwitch`): the plugins
 * hear a plugin switched on or off, with where the admin sent its item pages while it is off; the website plugin's
 * redirects follow it. Every plugin that is on after the switch hears it: the plugin itself only when switched on.
 */

const heard: { by: string, payload: unknown }[] = []
/** Whether the plugins' guard blocks switching them off (their open business, as the appointments plugin's). */
let blocked = false
/** What `onPluginSettings` told. */
const settingsHeard: { by: string, payload: unknown }[] = []
const listening = (name: string) => definePlugin({
  name,
  version: '1.0.0',
  description: 'Test only',
  settings: { fields: [{ kind: 'number', name: 'hours', label: 'Hours', min: 0, max: 168, defaultValue: 24 }, { kind: 'text', name: 'note', label: 'Note', maxLength: 50 }] },
  guards: async () => (blocked ? [{ level: 'block' as const, message: 'An appointment in the next 24 hours.' }] : []),
  hooks: {
    onPluginSwitch: async (_ctx, payload) => void heard.push({ by: name, payload }),
    onPluginSettings: async (_ctx, payload) => void settingsHeard.push({ by: name, payload })
  }
})
const shop = listening('shop')
const listener = listening('listener')

describe.skipIf(!TEST_DATABASE_URL)('the plugin switch as a hook', () => {
  let test: TestDatabase
  let hooks: ServiceContext['hooks']

  beforeAll(async () => {
    test = await createTestDatabase()
    hooks = (await loadPlugins([shop, listener], { db: test.db, migrate: false, pluginsDir: '.' })).hooks
    await refreshPluginSwitch(test.db)
  })
  afterAll(async () => {
    setPluginSwitch([], [])
    resetPermissions()
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks
  })

  it('tells the plugins that are on after the switch, with the item pages\' redirect when switched off', async () => {
    await setPluginEnabled(admin(), 'listener', { enabled: true })
    heard.length = 0
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    const on = { plugin: 'shop', enabled: true, redirectItemsTo: null, itemPaths: [] }
    expect(heard).toEqual([{ by: 'shop', payload: on }, { by: 'listener', payload: on }])

    heard.length = 0
    await turnOffPlugin(admin(), 'shop', { redirectItemsTo: '/winkel' })
    // No item pages without a plugin that gives them addresses; the target still goes along.
    expect(heard).toEqual([{ by: 'listener', payload: { plugin: 'shop', enabled: false, redirectItemsTo: '/winkel', itemPaths: [] } }])
  })

  it('checks the plugin guards again within the switch: business that came in while it waited still blocks (the concurrency pass)', async () => {
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    // The turn-off checks the guards, then waits for the plugin switch; meanwhile an appointment is booked.
    const lock = await holdLock(test.db, 'plugins')
    const turningOff = turnOffPlugin(admin(), 'shop', {})
    await lock.waiting(1)
    blocked = true
    try {
      await lock.release()
      await expect(turningOff).rejects.toMatchObject({ code: 'CONFLICT', message: 'An appointment in the next 24 hours.' })
      expect(isPluginOn('shop')).toBe(true)
    } finally {
      blocked = false
    }
  })

  it('tells the plugins that are on which settings of a plugin changed, after the save, and nothing for a save that changes none', async () => {
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    await setPluginEnabled(admin(), 'listener', { enabled: true })
    settingsHeard.length = 0
    await updatePluginSettings(admin(), 'shop', { values: { hours: 2 } })
    expect(settingsHeard).toEqual([{ by: 'shop', payload: { plugin: 'shop', changed: ['hours'] } }, { by: 'listener', payload: { plugin: 'shop', changed: ['hours'] } }])
    settingsHeard.length = 0
    await updatePluginSettings(admin(), 'shop', { values: { hours: 2 } })
    expect(settingsHeard).toEqual([])
  })
})
