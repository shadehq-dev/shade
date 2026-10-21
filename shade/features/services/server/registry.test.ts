import { afterEach, describe, expect, it } from 'vitest'
import type { DbOrTx } from '../../../platform/db'
import { setPluginServices, setPluginSwitch } from '../../../platform/plugins/switch'
import { missingDependencies, neededBy, readyServices, registerService, serviceStatus } from './registry'

const db = {} as DbOrTx
const state = { mailConfigured: true, accountsOn: false, statsOn: true }

registerService({ name: 'test-mail', configured: async () => state.mailConfigured })
registerService({ name: 'test-accounts', enabled: async () => state.accountsOn, dependsOn: ['test-mail'] })
registerService({ name: 'test-stats', enabled: async () => state.statsOn })

describe('the foundation services in one shape (decision 0010, cleanup step 5)', () => {
  afterEach(() => {
    Object.assign(state, { mailConfigured: true, accountsOn: false, statsOn: true })
    setPluginServices([])
    setPluginSwitch([], [])
  })

  it('tells whether a service is set up, on and ready; an unknown one is none of these', async () => {
    expect(await serviceStatus(db, 'test-mail')).toEqual({ configured: true, enabled: true, ready: true })
    expect(await serviceStatus(db, 'test-accounts')).toEqual({ configured: true, enabled: false, ready: false })
    expect(await serviceStatus(db, 'nope')).toEqual({ configured: false, enabled: false, ready: false })
    const ready = await readyServices(db)
    expect(['test-mail', 'test-stats'].every(name => ready.has(name))).toBe(true)
    expect(ready.has('test-accounts')).toBe(false)
  })

  it('names the services one needs that are not ready', async () => {
    expect(await missingDependencies(db, 'test-accounts')).toEqual([])
    state.mailConfigured = false
    expect(await missingDependencies(db, 'test-accounts')).toEqual(['test-mail'])
  })

  it('says what still needs a service: dependent services that are on, and plugins that are on', async () => {
    expect(await neededBy(db, 'test-mail')).toEqual({ services: [], plugins: false })
    state.accountsOn = true
    setPluginServices([['shop', ['test-mail']]])
    setPluginSwitch(['shop'], ['shop'])
    expect(await neededBy(db, 'test-mail')).toEqual({ services: ['test-accounts'], plugins: true })
    setPluginSwitch(['shop'], [])
    expect((await neededBy(db, 'test-mail')).plugins).toBe(false)
  })
})
