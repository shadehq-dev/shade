import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { setMaintenance } from '../../../../kernel/maintenance.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { createRebuildTrigger } from '../../../../features/publishing/server/rebuild-trigger.ts'
import { clearRebuildTargets, registerRebuildTarget, type RebuildBurst } from '../../../../features/publishing/server/rebuild.ts'

/* Rebuilds are held in maintenance mode and asked for once when it ends (decision 0002 point 16.2). */
describe.skipIf(!TEST_DATABASE_URL)('the rebuild trigger in maintenance mode', () => {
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
    setPluginSwitch([], [])
  })

  it('calls no build hook while it is on, and asks once for everything held when it is switched off', async () => {
    const bursts: RebuildBurst[] = []
    setPluginSwitch(['site-builder'], ['site-builder'])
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
})
