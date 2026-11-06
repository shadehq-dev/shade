import { afterEach, describe, expect, it } from 'vitest'
import type { DbOrTx } from '../../../../kernel/db'
import { setPluginCapabilityNeeds, setPluginSwitch } from '../../../../kernel/plugins/switch'
import { missingDependencies, neededBy, readyCapabilities, registerCapabilitySetup, capabilityStatus } from '../../../../features/capabilities/server/registry'

const db = {} as DbOrTx
const state = { mailConfigured: true, accountsOn: false, statsOn: true }

registerCapabilitySetup({ name: 'test-mail', configured: async () => state.mailConfigured })
registerCapabilitySetup({ name: 'test-accounts', enabled: async () => state.accountsOn, dependsOn: ['test-mail'] })
registerCapabilitySetup({ name: 'test-stats', enabled: async () => state.statsOn })

describe('the capability registry (decision 0010 point 2)', () => {
  afterEach(() => {
    Object.assign(state, { mailConfigured: true, accountsOn: false, statsOn: true })
    setPluginCapabilityNeeds([])
    setPluginSwitch([], [])
  })

  it('tells whether a capability is set up, on and ready; an unknown one is none of these', async () => {
    expect(await capabilityStatus(db, 'test-mail')).toEqual({ configured: true, enabled: true, ready: true })
    expect(await capabilityStatus(db, 'test-accounts')).toEqual({ configured: true, enabled: false, ready: false })
    expect(await capabilityStatus(db, 'nope')).toEqual({ configured: false, enabled: false, ready: false })
    const ready = await readyCapabilities(db)
    expect(['test-mail', 'test-stats'].every(name => ready.has(name))).toBe(true)
    expect(ready.has('test-accounts')).toBe(false)
  })

  it('names the capabilities one needs that are not ready', async () => {
    expect(await missingDependencies(db, 'test-accounts')).toEqual([])
    state.mailConfigured = false
    expect(await missingDependencies(db, 'test-accounts')).toEqual(['test-mail'])
  })

  it('says what still needs a capability: dependent capabilities that are on, and plugins that are on', async () => {
    expect(await neededBy(db, 'test-mail')).toEqual({ capabilities: [], plugins: false })
    state.accountsOn = true
    setPluginCapabilityNeeds([['shop', ['test-mail']]])
    setPluginSwitch(['shop'], ['shop'])
    expect(await neededBy(db, 'test-mail')).toEqual({ capabilities: ['test-accounts'], plugins: true })
    setPluginSwitch(['shop'], [])
    expect((await neededBy(db, 'test-mail')).plugins).toBe(false)
  })
})
