import { expect, test } from '../test'

// Every instance has Redis (decision 0003): the test API runs on the test Redis, and its health check says so.
test('answers its health check with its role and Redis up', async ({ request }) => {
  const response = await request.get('/health')
  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ ok: true, role: 'all', redis: 'up' })
})
