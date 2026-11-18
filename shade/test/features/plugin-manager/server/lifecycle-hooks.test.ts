// Every feature's manifest part, as the API loads them (decision 0004).
import '../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import { definePlugin, loadPlugins, setPluginSwitch } from '../../../../kernel/plugins/index.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { refreshPluginSwitch } from '../../../../features/plugin-manager/server/plugins.ts'
import { listPluginBackups, setPluginEnabled, turnOffPlugin, uninstallPlugin } from '../../../../features/plugin-manager/server/turn-off.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * The plugin's lifecycle hooks (decision 0007; C10, the sweep of capabilities and manifest parts without a test):
 * `onEnable` and `onDisable` run after a switch committed and never undo it; `onUninstall` runs with the backup safe,
 * and when it throws nothing is removed.
 */

const calls: string[] = []
const hooked = definePlugin({
  name: 'hooked',
  version: '1.0.0',
  description: 'Test only',
  onEnable: async () => void calls.push('enable'),
  onDisable: async () => void calls.push('disable'),
  onUninstall: async () => void calls.push('uninstall')
})
/** A plugin whose hooks all fail: a failing switch hook is logged, a failing clean-up stops the uninstall. */
const brittle = definePlugin({
  name: 'brittle',
  version: '1.0.0',
  description: 'Test only',
  onEnable: async () => {
    throw new Error('enable failed')
  },
  onDisable: async () => {
    throw new Error('disable failed')
  },
  onUninstall: async () => {
    throw new Error('clean-up failed')
  }
})

describe('the plugin lifecycle hooks', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([hooked, brittle], { db: test.db, migrate: false, pluginsDir: '.' })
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
    rebuild: { request: () => {}, flush: async () => {} }
  })

  it('runs onEnable when switched on, onDisable when switched off, and onUninstall when uninstalled, once each', async () => {
    await setPluginEnabled(admin(), 'hooked', { enabled: true })
    expect(calls).toEqual(['enable'])
    // Switched on again while on: nothing changed, no hook.
    await setPluginEnabled(admin(), 'hooked', { enabled: true })
    expect(calls).toEqual(['enable'])
    await turnOffPlugin(admin(), 'hooked', {})
    expect(calls).toEqual(['enable', 'disable'])
    expect(await uninstallPlugin(admin(), 'hooked', { confirm: 'hooked' })).toMatchObject({ plugin: 'hooked' })
    expect(calls).toEqual(['enable', 'disable', 'uninstall'])
  })

  it('keeps the switch when onEnable or onDisable throws, and stops the uninstall when onUninstall throws', async () => {
    await expect(setPluginEnabled(admin(), 'brittle', { enabled: true })).resolves.toMatchObject({ name: 'brittle', enabled: true })
    await turnOffPlugin(admin(), 'brittle', {})
    await expect(uninstallPlugin(admin(), 'brittle', { confirm: 'brittle' })).rejects.toThrow('clean-up failed')
    // The backup is rolled back with the rest: nothing of the uninstall is left.
    expect((await listPluginBackups(admin())).filter(backup => backup.plugin === 'brittle')).toEqual([])
    // Still installed: it can be switched on again.
    await expect(setPluginEnabled(admin(), 'brittle', { enabled: true })).resolves.toMatchObject({ enabled: true })
  })
})
