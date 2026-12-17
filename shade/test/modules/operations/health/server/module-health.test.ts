import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import '../../../../../exports/register-modules.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
// The errors part sets the fault boundary's ports when it loads.
import '../../../../../modules/errors/errors/server/index.ts'
import { listModuleHealth } from '../../../../../modules/operations/health/server/module-health.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The modules' health for an admin (decision 0003 point 20.6), on the Modules page: what the kernel's fault boundary
 * measures (`shade/test/kernel/modules/fault-boundary.test.ts`), for those who may read the modules' health.
 */
describe('the modules\' health on the Modules page', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  afterEach(() => {
    resetPermissions()
  })

  it('lists every module with its state, healthy while nothing fails, for those who may read the modules\' health', async () => {
    const list = await listModuleHealth(testContext(test.db), [{ name: 'webhooks.sweep', feature: 'webhooks' }])
    expect(list.map(row => row.module)).toContain('webhooks')
    expect(list.map(row => row.module)).toContain('content')
    expect(list.every(row => row.healthy && row.state === 'on')).toBe(true)
    expect(list.find(row => row.module === 'webhooks')).toMatchObject({ optional: true, measured: { schedules: [{ schedule: 'webhooks.sweep', lastRun: null }] } })
    await expect(listModuleHealth(testContext(test.db, { actor: testActor('editor') }), [])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listModuleHealth(testContext(test.db, { actor: null }), [])).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
