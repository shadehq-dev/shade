import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// Every feature's manifest part, as the API loads them (the rebuild target among them).
import '../../../../../exports/manifest-parts.ts'
import { createRebuildTrigger } from '../../../../../modules/delivery/content-delivery/server/rebuild-trigger.ts'
import { moduleKv } from '../../../../../modules/kv/kv/server/index.ts'
import { testInstance, type TestInstance } from '../../../../../module-sdk/testing.ts'
import probe, { menuChanged } from '../../../../testing/fixtures/modules/rebuild-probe/module.ts'

/* The `rebuild-probe` fixture (decision 0002 point 2): a module's rebuild through the public SDK. */

describe('rebuild-probe: a plugin that asks for a rebuild and builds', () => {
  let instance: TestInstance
  let trigger: ReturnType<typeof createRebuildTrigger>
  beforeAll(async () => {
    instance = await testInstance([probe], { context: () => ({ rebuild: trigger }) })
    trigger = createRebuildTrigger({ db: instance.db, debounceMs: 60_000, onError: (error) => {
      throw error
    } })
  })
  afterAll(async () => {
    await instance.close()
  })

  it('builds once for two changes asked for together', async () => {
    menuChanged(instance.ctx())
    menuChanged(instance.ctx())
    await trigger.flush()
    const kv = moduleKv(instance.ctx())
    expect(await kv.get('builds')).toBe(1)
    expect(await kv.get('build:1')).toEqual({ reasons: [expect.stringContaining('menu changed')] })
  })
})
