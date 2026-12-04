import { describe, expect, it } from 'vitest'
import { upgradePlan, type UpgradeState } from '../../../kernel/upgrades/plan.ts'

const entry = (tag: string, when: number) => ({ tag, when })

describe('upgradePlan (decision 0002 point 9.2)', () => {
  const state = (over: Partial<UpgradeState> = {}): UpgradeState => ({
    modules: [
      { name: 'shop', version: '1.0.0', shade: '^0.1.0', journal: [entry('0000_shop', 10)] },
      { name: 'reviews', version: '1.0.0', shade: '^0.1.0', requires: { shop: '^1.0.0' } }
    ],
    applied: { core: [1, 2], modules: { shop: [10] } },
    dataMigrations: [],
    ...over
  })

  it('lists core\'s and the plugins\' migrations the target will run', () => {
    const plan = upgradePlan({
      shade: '0.1.1',
      journal: [entry('0000_a', 1), entry('0001_b', 2), entry('0002_c', 3)],
      modules: [{ name: 'shop', version: '1.1.0', shade: '^0.1.0', journal: [entry('0000_shop', 10), entry('0001_prices', 11)] }]
    }, state())
    expect(plan.migrations).toEqual({ core: ['0002_c'], modules: { shop: ['0001_prices'] } })
    expect(plan).toMatchObject({ modules: [], blocking: [], ready: true })
  })

  it('names the plugins that no longer fit: another SHADE range, or what they require gone out of range', () => {
    const range = upgradePlan({ shade: '0.2.0' }, state())
    expect(range.modules).toEqual([
      { name: 'shop', version: '1.0.0', problem: 'works with SHADE ^0.1.0, not 0.2.0' },
      { name: 'reviews', version: '1.0.0', problem: 'works with SHADE ^0.1.0, not 0.2.0' }
    ])
    expect(range.ready).toBe(false)
    // A staged major version of shop leaves reviews behind.
    const major = upgradePlan({ shade: '0.1.1', modules: [{ name: 'shop', version: '2.0.0', shade: '^0.1.0' }] }, state())
    expect(major.modules).toEqual([{ name: 'reviews', version: '1.0.0', problem: expect.stringContaining('shop') }])
    // A module left out for its range takes those that build on it along, as at start.
    const leftOut = upgradePlan({ shade: '0.2.0' }, state({ modules: [
      { name: 'shop', version: '1.0.0', shade: '^0.1.0' },
      { name: 'reviews', version: '1.0.0', shade: '>=0.1.0', requires: { shop: '^1.0.0' } }
    ] }))
    expect(leftOut.modules).toEqual([
      { name: 'shop', version: '1.0.0', problem: 'works with SHADE ^0.1.0, not 0.2.0' },
      { name: 'reviews', version: '1.0.0', problem: 'Module "reviews" requires "shop" ^1.0.0, which was left out' }
    ])
  })

  it('lists the data migrations still open: rows not done, and registered ones the database has not seen or holds at a lower version', () => {
    const plan = upgradePlan({ shade: '0.1.1' }, state({
      dataMigrations: [{ id: 'shop:prices', version: 1, state: 'running' }, { id: 'core:slugs', version: 1, state: 'done' }, { id: 'shop:stock', version: 1, state: 'done' }],
      registered: { 'shop:prices': 1, 'core:slugs': 2, 'shop:stock': 1, 'core:new': 1 }
    }))
    expect(plan.openDataMigrations).toEqual([
      { id: 'core:new', version: 1, state: null },
      { id: 'core:slugs', version: 2, state: null },
      { id: 'shop:prices', version: 1, state: 'running' }
    ])
    // Open ones alone do not block.
    expect(plan.ready).toBe(true)
  })

  it('blocks on a staged plugin whose contractAfter is not met, but not on a first install', () => {
    const contracting = { name: 'shop', version: '2.0.0', shade: '^0.1.0', contractAfter: { prices: 2 } }
    const blocked = upgradePlan({ shade: '0.1.1', modules: [contracting] }, state({ modules: [{ name: 'shop', version: '1.0.0', shade: '^0.1.0' }], dataMigrations: [{ id: 'shop:prices', version: 2, state: 'running' }] }))
    expect(blocked.blocking).toEqual([{ module: 'shop', version: '2.0.0', problem: expect.stringContaining('prices must be done at version 2') }])
    expect(blocked.ready).toBe(false)
    const met = upgradePlan({ shade: '0.1.1', modules: [contracting] }, state({ modules: [], dataMigrations: [{ id: 'shop:prices', version: 2, state: 'done' }] }))
    expect(met.blocking).toEqual([])
    const fresh = upgradePlan({ shade: '0.1.1', modules: [{ ...contracting, name: 'fresh' }] }, state({ modules: [] }))
    expect(fresh.blocking).toEqual([])
  })
})
