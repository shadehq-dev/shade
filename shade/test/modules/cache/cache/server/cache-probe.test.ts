import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { testInstance, type TestInstance } from '../../../../../module-sdk/testing.ts'
import probe, { freeTimes, openingHoursChanged } from '../../../../testing/fixtures/modules/cache-probe/module.ts'

/* The `cache-probe` fixture (decision 0002 point 2): a module's cache through the public SDK. */

describe('cache-probe: values a plugin keeps in its cache', () => {
  let instance: TestInstance
  const { cache } = memoryCoordination()
  beforeAll(async () => {
    instance = await testInstance([probe], { context: () => ({ cache }) })
  })
  afterAll(async () => {
    await instance.close()
  })

  it('works a value out once, and again after its tag is cleared', async () => {
    let worked = 0
    const workOut = async () => {
      worked++
      return ['ma 10:00', 'di 14:00']
    }
    expect(await freeTimes(instance.ctx(), '2026-48', workOut)).toEqual(['ma 10:00', 'di 14:00'])
    expect(await freeTimes(instance.ctx(), '2026-48', workOut)).toEqual(['ma 10:00', 'di 14:00'])
    expect(worked).toBe(1)
    await openingHoursChanged(instance.ctx())
    await freeTimes(instance.ctx(), '2026-48', workOut)
    expect(worked).toBe(2)
  })
})
