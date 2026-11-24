import { describe, expect, it } from 'vitest'
import { upgradeInOrder, type UpgradeSteps } from '../../../kernel/upgrades/order.ts'

describe('upgradeInOrder (decision 0002 point 6)', () => {
  /** Steps that write down when each runs; `fail` names one that throws. */
  const steps = (calls: string[], fail?: string): UpgradeSteps<{ name: string }> => {
    const step = <T>(name: string, value: T) => async () => {
      calls.push(name)
      if (fail === name) throw new Error(`${name} failed`)
      return value
    }
    return {
      pendingCore: step('pending', { core: ['0064_x'], plugins: {} }),
      backup: { before: async (pending) => {
        calls.push(`backup ${pending.core.join(',')}`)
        if (fail === 'backup') throw new Error('backup failed')
      }, taken: () => 'backup-x-from-0063' },
      migrateCore: step('core migrations', undefined),
      switchStaged: step('staged packages', undefined),
      loadPlugins: step('plugins', { loaded: { name: 'loaded' }, migrated: { shop: ['0001_x'] } }),
      record: async (migrations, loaded, backupId) => {
        calls.push(`record ${JSON.stringify(migrations)} ${loaded.name} ${backupId}`)
      }
    }
  }

  it('backs up, migrates core, switches in the staged packages, loads the plugins (their migrations), then records what was applied', async () => {
    const calls: string[] = []
    expect(await upgradeInOrder(steps(calls))).toEqual({ name: 'loaded' })
    expect(calls).toEqual(['pending', 'backup 0064_x', 'core migrations', 'staged packages', 'plugins', 'record {"core":["0064_x"],"plugins":{"shop":["0001_x"]}} loaded backup-x-from-0063'])
  })

  it('migrates nothing when the backup fails, and records nothing when a step fails', async () => {
    const calls: string[] = []
    await expect(upgradeInOrder(steps(calls, 'backup'))).rejects.toThrow('backup failed')
    expect(calls).toEqual(['pending', 'backup 0064_x'])
    const late: string[] = []
    await expect(upgradeInOrder(steps(late, 'plugins'))).rejects.toThrow('plugins failed')
    expect(late.some(call => call.startsWith('record'))).toBe(false)
  })
})
