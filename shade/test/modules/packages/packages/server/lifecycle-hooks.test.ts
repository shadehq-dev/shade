// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { defineModule, loadModules, setInstalledModuleSwitch } from '../../../../../kernel/modules/index.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { removeModulePackage } from '../../../../../modules/packages/packages/server/packages.ts'
import { refreshInstalledModuleSwitch } from '../../../../../modules/packages/packages/server/modules.ts'
import { listModuleBackups, setModuleEnabled, turnOffModule, uninstallModule } from '../../../../../modules/packages/packages/server/turn-off.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * The module's lifecycle hooks (decision 0011; C10, the sweep of capabilities and manifest parts without a test):
 * `onEnable` and `onDisable` run after a switch committed and never undo it; `onUninstall` runs with the backup safe,
 * and when it throws nothing is removed.
 */

const calls: string[] = []
const hooked = defineModule({
  name: 'hooked',
  version: '1.0.0',
  description: 'Test only',
  onEnable: async () => void calls.push('enable'),
  onDisable: async () => void calls.push('disable'),
  onUninstall: async () => void calls.push('uninstall')
})
/** A module from a package, that blocks its switch-off while it has open business. */
let open = true
const packed = defineModule({
  name: 'packed',
  version: '1.0.0',
  description: 'Test only',
  guards: async () => open ? [{ level: 'block', message: 'There are open bookings.' }] : [],
  onDisable: async () => void calls.push('packed disable')
})
/** A module whose hooks all fail: a failing switch hook is logged, a failing clean-up stops the uninstall. */
const brittle = defineModule({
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

describe('the module lifecycle hooks', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([hooked, brittle, packed], { db: test.db, migrate: false, modulesDir: '.' })
    await refreshInstalledModuleSwitch(test)
  })
  afterAll(async () => {
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db)

  it('runs onEnable when switched on, onDisable when switched off, and onUninstall when uninstalled, once each', async () => {
    await setModuleEnabled(admin(), 'hooked', { enabled: true })
    expect(calls).toEqual(['enable'])
    // Switched on again while on: nothing changed, no hook.
    await setModuleEnabled(admin(), 'hooked', { enabled: true })
    expect(calls).toEqual(['enable'])
    await turnOffModule(admin(), 'hooked', {})
    expect(calls).toEqual(['enable', 'disable'])
    expect(await uninstallModule(admin(), 'hooked', { confirm: 'hooked' })).toMatchObject({ plugin: 'hooked' })
    expect(calls).toEqual(['enable', 'disable', 'uninstall'])
  })

  it('keeps the switch when onEnable or onDisable throws, and stops the uninstall when onUninstall throws', async () => {
    await expect(setModuleEnabled(admin(), 'brittle', { enabled: true })).resolves.toMatchObject({ name: 'brittle', enabled: true })
    await turnOffModule(admin(), 'brittle', {})
    await expect(uninstallModule(admin(), 'brittle', { confirm: 'brittle' })).rejects.toThrow('clean-up failed')
    // The backup is rolled back with the rest: nothing of the uninstall is left.
    expect((await listModuleBackups(admin())).filter(backup => backup.plugin === 'brittle')).toEqual([])
    // Still installed: it can be switched on again.
    await expect(setModuleEnabled(admin(), 'brittle', { enabled: true })).resolves.toMatchObject({ enabled: true })
  })

  it('removes a package through the guarded switch-off: a guard blocks it, and otherwise onDisable runs', async () => {
    await test.owner.insert(tables.modulePackages).values({ name: 'packed', version: '1.0.0', package: {}, signedBy: 'official' })
    await setModuleEnabled(admin(), 'packed', { enabled: true })
    await expect(removeModulePackage(admin(), 'packed')).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await test.owner.select().from(tables.modulePackages)).map(row => row.name)).toContain('packed')
    open = false
    await removeModulePackage(admin(), 'packed')
    expect(calls).toContain('packed disable')
    expect((await test.owner.select().from(tables.modulePackages)).map(row => row.name)).not.toContain('packed')
  })
})
