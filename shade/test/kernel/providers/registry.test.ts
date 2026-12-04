import { afterEach, describe, expect, it } from 'vitest'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { setModuleCapabilityNeeds, setInstalledModuleSwitch } from '../../../kernel/modules/switch.ts'
import { listProviders, missingDependencies, neededBy, readModulesOnWith, readyProviders, registerProviderSetup, providerStatus } from '../../../kernel/providers/registry.ts'

const db = {} as DbOrTx
const state = { mailConfigured: true, accountsOn: false, statsOn: true }

registerProviderSetup({ name: 'test-mail', configured: async () => state.mailConfigured })
registerProviderSetup({ name: 'test-accounts', enabled: async () => state.accountsOn, dependsOn: ['test-mail'] })
registerProviderSetup({ name: 'test-stats', enabled: async () => state.statsOn })

describe('the provider registry (decision 0002 point 13)', () => {
  afterEach(() => {
    Object.assign(state, { mailConfigured: true, accountsOn: false, statsOn: true })
    setModuleCapabilityNeeds([])
    setInstalledModuleSwitch([], [])
    readModulesOnWith(null)
  })

  it('replaces a provider registered again under its name (a module evaluated again in development)', async () => {
    registerProviderSetup({ name: 'test-stats', enabled: async () => false })
    expect(listProviders().filter(provider => provider.name === 'test-stats')).toHaveLength(1)
    expect((await providerStatus(db, 'test-stats')).enabled).toBe(false)
    registerProviderSetup({ name: 'test-stats', enabled: async () => state.statsOn })
  })

  it('asks Postgres which plugins are on once the plugin manager says how: one switched on elsewhere still needs its provider', async () => {
    setModuleCapabilityNeeds([['shop', ['test-mail']], ['addon', ['test-mail']]])
    // This container has not heard of the switch yet; Postgres (as the provider lock's transaction sees it) has.
    setInstalledModuleSwitch(['shop', 'addon'], [])
    readModulesOnWith(async () => ['shop'])
    expect((await neededBy(db, 'test-mail')).plugins).toBe(true)
    // And the other way round: switched off in Postgres, still on in this container's memory.
    setInstalledModuleSwitch(['shop', 'addon'], ['shop', 'addon'])
    readModulesOnWith(async () => [])
    expect((await neededBy(db, 'test-mail')).plugins).toBe(false)
  })

  it('tells whether a provider is set up, on and ready; an unknown one is none of these', async () => {
    expect(await providerStatus(db, 'test-mail')).toEqual({ configured: true, enabled: true, ready: true })
    expect(await providerStatus(db, 'test-accounts')).toEqual({ configured: true, enabled: false, ready: false })
    expect(await providerStatus(db, 'nope')).toEqual({ configured: false, enabled: false, ready: false })
    const ready = await readyProviders(db)
    expect(['test-mail', 'test-stats'].every(name => ready.has(name))).toBe(true)
    expect(ready.has('test-accounts')).toBe(false)
  })

  it('names the providers one needs that are not ready', async () => {
    expect(await missingDependencies(db, 'test-accounts')).toEqual([])
    state.mailConfigured = false
    expect(await missingDependencies(db, 'test-accounts')).toEqual(['test-mail'])
  })

  it('says what still needs a provider: dependent providers that are on, and plugins that are on', async () => {
    expect(await neededBy(db, 'test-mail')).toEqual({ providers: [], plugins: false })
    state.accountsOn = true
    setModuleCapabilityNeeds([['shop', ['test-mail']]])
    setInstalledModuleSwitch(['shop'], ['shop'])
    expect(await neededBy(db, 'test-mail')).toEqual({ providers: ['test-accounts'], plugins: true })
    setInstalledModuleSwitch(['shop'], [])
    expect((await neededBy(db, 'test-mail')).plugins).toBe(false)
  })
})
