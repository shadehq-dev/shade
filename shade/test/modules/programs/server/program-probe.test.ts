import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeProgramHost, testInstance, type TestInstance } from '../../../../module-sdk/testing.ts'
import probe, { priceOf } from '../../../testing/fixtures/modules/program-probe/module.ts'

/* The `program-probe` fixture (decision 0002 point 2): a client's program called through the public SDK. */

describe('program-probe: a plugin that calls the client\'s program', () => {
  let instance: TestInstance
  beforeAll(async () => {
    instance = await testInstance([probe])
  })
  afterAll(async () => {
    await instance.close()
  })

  it('asks the program through the host and reads its answer', async () => {
    const fake = await fakeProgramHost(instance.db, {
      'price-model': call => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cents: new TextDecoder().decode(call.body).includes('mok') ? 1250 : 0 }) })
    })
    expect(await priceOf(instance.ctx('admin', { extra: { programHost: fake.programHost } }), 'mok')).toBe(1250)
    expect(fake.calls).toMatchObject([{ name: 'price-model', method: 'POST', path: '/price' }])
  })
})
