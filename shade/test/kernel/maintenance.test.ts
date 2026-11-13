import { afterEach, describe, expect, it } from 'vitest'
import { isMaintenanceForced, isMaintenanceOn, isMaintenanceRefusal, maintenanceRefusal, maintenanceState, onMaintenanceChange, setMaintenance, setMaintenanceForced } from '../../kernel/maintenance.ts'

/* What each container keeps of maintenance mode (decision 0002 point 16.1): the stored switch, or the environment's. */
describe('maintenance mode in the kernel', () => {
  afterEach(() => {
    setMaintenance()
    setMaintenanceForced(false)
  })

  const on = { on: true, message: 'Back at noon', since: '2026-11-11T10:00:00.000Z', by: 'Admin' }

  it('is off until set, follows the stored switch, and the environment wins over it', () => {
    expect(isMaintenanceOn()).toBe(false)
    setMaintenance(on)
    expect(isMaintenanceOn()).toBe(true)
    expect(maintenanceState()).toEqual({ ...on, forced: false })
    setMaintenance()
    setMaintenanceForced(true)
    expect(isMaintenanceOn()).toBe(true)
    expect(isMaintenanceForced()).toBe(true)
  })

  it('tells listeners when it goes on and off, not when only the message changes, and keeps telling the others when one throws', () => {
    const heard: boolean[] = []
    onMaintenanceChange(() => {
      throw new Error('a broken listener')
    })
    const stop = onMaintenanceChange(value => heard.push(value))
    setMaintenance(on)
    setMaintenance({ ...on, message: 'Later' })
    setMaintenanceForced(true)
    setMaintenance()
    setMaintenanceForced(false)
    stop()
    setMaintenance(on)
    expect(heard).toEqual([true, false])
  })

  it('refuses with the code, the key and only the admin\'s message, never the message of the environment\'s mode', () => {
    setMaintenance(on)
    const refusal = maintenanceRefusal()
    expect(refusal.code).toBe('UNAVAILABLE')
    expect(refusal.key).toBe('api.errors.maintenance')
    expect(refusal.params).toEqual({ message: 'Back at noon' })
    expect(refusal.message).toBe('Back at noon')
    expect(isMaintenanceRefusal(refusal)).toBe(true)
    setMaintenance({ ...on, message: null })
    expect(maintenanceRefusal().params).toBeUndefined()
    setMaintenance(on)
    setMaintenanceForced(true)
    expect(maintenanceRefusal().params).toBeUndefined()
  })
})
