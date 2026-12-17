import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { setMaintenance } from '../../../../../kernel/maintenance.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { createRebuildTrigger } from '../../../../../modules/delivery/content-delivery/server/rebuild-trigger.ts'
import { rebuildPortNow } from '../../../../../modules/delivery/content-delivery/server/rebuild-port.ts'
import { clearRebuildTargets, registerRebuildTarget, type RebuildBurst } from '../../../../../modules/delivery/content-delivery/server/rebuild.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { createEntry, publishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { followPublicPaths } from '../../../../../modules/content/paths/server/moves.ts'
import { languagesOf, publicAddresses } from '../../../../../modules/content/paths/server/addresses.ts'
import { readSiteSettings } from '../../../../../modules/settings/settings/server/index.ts'
import { testContext } from '../../../../testing/context.ts'

/* Rebuilds are held in maintenance mode and asked for once when it ends (decision 0004 point 14.2). */
describe('the rebuild trigger in maintenance mode', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  afterEach(() => {
    setMaintenance()
    clearRebuildTargets()
    setInstalledModuleSwitch([], [])
  })

  it('calls no build hook while it is on, and asks once for everything held when it is switched off', async () => {
    const bursts: RebuildBurst[] = []
    setInstalledModuleSwitch(['site-builder'], ['site-builder'])
    registerRebuildTarget('site-builder', async (_ctx, burst) => void bursts.push(burst))
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, onError: () => {} })

    setMaintenance({ on: true, message: null, since: null, by: null })
    trigger.request('Published a page', null)
    await new Promise(resolve => setTimeout(resolve, 30))
    trigger.request('Published a post', null)
    await trigger.flush()
    expect(bursts).toEqual([])

    setMaintenance()
    await trigger.flush()
    expect(bursts).toEqual([{ reasons: ['Published a page', 'Published a post'], requestedById: null }])

    // Nothing held: switching it on and off again asks for nothing.
    setMaintenance({ on: true, message: null, since: null, by: null })
    setMaintenance()
    await trigger.flush()
    expect(bursts).toHaveLength(1)
  })

  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  it('rebuilds a burst once, with its reasons once each, the first person who asked and never the system as requester', async () => {
    const bursts: RebuildBurst[] = []
    setInstalledModuleSwitch(['site-builder'], ['site-builder'])
    registerRebuildTarget('site-builder', async (_ctx, burst) => void bursts.push(burst))
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 30, onError: () => {} })
    trigger.request('Published a page', SYSTEM_ACTOR_ID)
    trigger.request('Published a page', 'editor-1')
    trigger.request('Published a post', 'editor-2')
    await wait(80)
    await trigger.flush()
    expect(bursts).toEqual([{ reasons: ['Published a page', 'Published a post'], requestedById: 'editor-1' }])
  })

  it('does not wait past maxWaitMs while requests keep coming', async () => {
    const bursts: RebuildBurst[] = []
    setInstalledModuleSwitch(['site-builder'], ['site-builder'])
    registerRebuildTarget('site-builder', async (_ctx, burst) => void bursts.push(burst))
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 60, maxWaitMs: 100, onError: () => {} })
    // 180 ms of requests, each inside the debounce: only the cap can fire it before they stop.
    for (let at = 0; at < 6; at++) {
      trigger.request(`edit ${at}`, null)
      await wait(30)
    }
    expect(bursts.length).toBeGreaterThanOrEqual(1)
    await trigger.flush()
  })

  it('runs one rebuild at a time: a burst that ends meanwhile waits for it', async () => {
    const events: string[] = []
    let release!: () => void
    const held = new Promise<void>(resolve => (release = resolve))
    setInstalledModuleSwitch(['site-builder'], ['site-builder'])
    registerRebuildTarget('site-builder', async (_ctx, burst) => {
      events.push(`start ${burst.reasons[0]}`)
      if (burst.reasons[0] === 'first') await held
      events.push(`end ${burst.reasons[0]}`)
    })
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, onError: () => {} })
    trigger.request('first', null)
    await wait(60)
    trigger.request('second', null)
    await wait(60)
    expect(events).toEqual(['start first'])
    release()
    await trigger.flush()
    expect(events).toEqual(['start first', 'end first', 'start second', 'end second'])
  })

  it('drops a target\'s own requests, and a target that throws does not stop the others', async () => {
    const seen: string[] = []
    const errors: unknown[] = []
    setInstalledModuleSwitch(['broken', 'asker', 'last'], ['broken', 'asker', 'last'])
    registerRebuildTarget('broken', async () => {
      throw new Error('hook down')
    })
    registerRebuildTarget('asker', async (ctx, burst) => {
      seen.push(`asker ${burst.reasons.join(',')}`)
      // RS10f: the target's context carries the no-op port, so this ask is dropped.
      rebuildPortNow(ctx).request('again', null)
    })
    registerRebuildTarget('last', async (_ctx, burst) => void seen.push(`last ${burst.reasons.join(',')}`))
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, onError: error => void errors.push(error) })
    trigger.request('Published a page', null)
    await trigger.flush()
    await wait(60)
    await trigger.flush()
    expect(seen).toEqual(['asker Published a page', 'last Published a page'])
    expect(errors).toHaveLength(1)
  })
})

/* A build reads the address index (`/pages`): before a burst builds, the trigger follows every address. */
describe('the rebuild trigger and the address index', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
  })
  afterAll(async () => {
    resetEntryProbe()
    clearRebuildTargets()
    await test.drop()
  })

  it('follows every address before the targets build, so they read an index that says what the sources say', async () => {
    const ctx = testContext(test.db)
    const page = await createEntry(ctx, PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(ctx, PAGES, page.id, {})
    await followPublicPaths(ctx)
    // As if something the events miss changed what the sources say: the index no longer holds the page.
    await test.owner.delete(tables.publicPaths)
    const seen: string[][] = []
    setInstalledModuleSwitch(['entry-probe', 'site-builder'], ['entry-probe', 'site-builder'])
    registerRebuildTarget('site-builder', async () => void seen.push((await publicAddresses(ctx, languagesOf(await readSiteSettings(test)))).map(address => address.path)))
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, context: () => ctx, onError: (error) => {
      throw error
    } })
    trigger.request('Published a page', null)
    await trigger.flush()
    expect(seen).toEqual([['/over-ons']])
  })
})
