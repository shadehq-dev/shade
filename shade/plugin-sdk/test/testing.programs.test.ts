import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'
import { definePlugin } from '../../kernel/plugins/define.ts'
import { callProgram } from '../server.ts'
import { fakeProgramHost, testInstance, type TestInstance } from '../testing.ts'

/*
 * The testing entry's `fakeProgramHost` (decision 0002 point 14, shade-services plan step H6): a plugin's tests call the
 * client's programs through a stand-in host, with the answers they choose, and the plugin's `programs` capability still
 * decides what it may call.
 */

const plugin = definePlugin({
  name: 'quotes-probe',
  version: '0.1.0',
  description: 'Test only',
  capabilities: { programs: { names: ['price-model'] } }
})

describe.skipIf(!TEST_DATABASE_URL)('fakeProgramHost', () => {
  let shop: TestInstance
  beforeAll(async () => {
    shop = await testInstance([plugin])
  })
  afterAll(() => shop.close())

  it('answers a plugin\'s calls with what the test chose, keeps them, and leaves the capability in charge', async () => {
    const fake = await fakeProgramHost(shop.db, {
      'price-model': call => ({ status: 201, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: call.path, price: 12 }) }),
      'other-model': undefined
    })
    const ctx = shop.ctx('admin', { extra: { programHost: fake.programHost } })
    const answer = await callProgram(ctx, 'price-model', { method: 'POST', path: '/price?item=1', headers: { 'content-type': 'application/json' }, body: '{"item":1}' })
    expect(answer.status).toBe(201)
    expect(await answer.json()).toEqual({ path: '/price?item=1', price: 12 })
    expect(fake.calls).toMatchObject([{ name: 'price-model', method: 'POST', path: '/price?item=1' }])
    expect(new TextDecoder().decode(fake.calls[0]!.body)).toBe('{"item":1}')

    // A program its capability does not name stays refused.
    await expect(callProgram(ctx, 'other-model', { path: '/' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(fake.calls).toHaveLength(1)
  })

  it('echoes the method and path when the test gives no answer', async () => {
    const fake = await fakeProgramHost(shop.db, { 'price-model': undefined })
    const answer = await callProgram(shop.ctx('admin', { extra: { programHost: fake.programHost } }), 'price-model', { path: '/hello' })
    expect(await answer.text()).toBe('GET /hello')
  })
})
