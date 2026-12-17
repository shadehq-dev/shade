import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { realtimeChannel } from '../../../../../modules/realtime/realtime/server/updates.ts'
import { testInstance, type TestInstance } from '../../../../../module-sdk/testing.ts'
import probe, { nextCalled } from '../../../../testing/fixtures/modules/realtime-probe/module.ts'

/* The `realtime-probe` fixture (decision 0002 point 2): a module's realtime updates through the public SDK. */

describe('realtime-probe: a page told its topic changed', () => {
  let instance: TestInstance
  const { messages } = memoryCoordination()
  beforeAll(async () => {
    instance = await testInstance([probe], { context: () => ({ messages }) })
  })
  afterAll(async () => {
    await instance.close()
  })

  it('tells the listeners of that counter only', async () => {
    const heard: string[] = []
    await messages.subscribe(realtimeChannel('realtime-probe', 'counter:1'), message => void heard.push(message.kind))
    await messages.subscribe(realtimeChannel('realtime-probe', 'counter:2'), () => void heard.push('another counter'))
    await nextCalled(instance.ctx(), '1')
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(heard).toEqual(['changed'])
  })
})
