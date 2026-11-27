import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pluginKv } from '../../../../features/kv/server/index.ts'
import { runQueuedJobs, testInstance, type TestInstance } from '../../../../plugin-sdk/testing.ts'
import probe, { orderPlaced } from '../../../testing/fixtures/plugins/queue-probe/plugin.ts'

/* The `queue-probe` fixture (decision 0002 point 2): a plugin's queued job through the public SDK. */

describe('queue-probe: a job a plugin queues', () => {
  let instance: TestInstance
  beforeAll(async () => {
    instance = await testInstance([probe])
  })
  afterAll(async () => {
    await instance.close()
  })

  it('runs the job once per key, later, as the plugin', async () => {
    await orderPlaced(instance.ctx(), 'A-1')
    await orderPlaced(instance.ctx(), 'A-1')
    expect(await pluginKv(instance.ctx()).get('sent:A-1')).toBeNull()
    expect(await runQueuedJobs(instance.ctx())).toHaveLength(1)
    expect(await pluginKv(instance.ctx()).get('sent:A-1')).toEqual({ by: 'queue-probe' })
  })
})
