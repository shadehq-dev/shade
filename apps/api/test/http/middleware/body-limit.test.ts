import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../../src/config.ts'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import { defaultBodyLimit, limitBody } from '../../../src/http/middleware/body-limit.ts'
import { TEST_ENV, testConfig } from '../../testing/runtime.ts'

/** An app whose only route reads its body, as a route does, behind `middleware`. */
const appWith = (middleware: ReturnType<typeof limitBody>) =>
  new Hono<AppEnv>()
    .onError(onError)
    .post('/x', middleware, async c => c.json({ read: (await c.req.text()).length }))

/** Posts `size` bytes, stating their length like a client normally does. */
const post = (middleware: ReturnType<typeof limitBody>, size: number) =>
  appWith(middleware).request('/x', { method: 'POST', body: 'a'.repeat(size), headers: { 'content-length': String(size) } })

describe('defaultBodyLimit', () => {
  const limit = defaultBodyLimit(testConfig({ BODY_LIMIT_BYTES: '1024' }))

  it('lets a body through up to BODY_LIMIT_BYTES', async () => {
    const response = await post(limit, 1024)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ read: 1024 })
  })

  it('refuses a larger body with 413', async () => {
    expect((await post(limit, 1025)).status).toBe(413)
  })

  it('refuses a body over the limit even when the request does not state its length', async () => {
    const response = await appWith(limit).request('/x', { method: 'POST', body: 'a'.repeat(2000) })
    expect(response.status).toBe(413)
  })

  it('is 1 MB unless BODY_LIMIT_BYTES says otherwise', () => {
    expect(loadConfig(TEST_ENV).BODY_LIMIT_BYTES).toBe(1_048_576)
  })
})

describe('limitBody', () => {
  const limited = () => limitBody(50, 'media.errors.tooLarge', 'The file is too large')

  it('lets a body under or at the limit through', async () => {
    expect((await post(limited(), 10)).status).toBe(200)
    expect((await post(limited(), 50)).status).toBe(200)
  })

  it('refuses a body over the limit as VALIDATION with its translation key', async () => {
    const response = await post(limited(), 51)
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ error: { code: 'VALIDATION', message: 'The file is too large', key: 'media.errors.tooLarge' } })
  })

  it('refuses a body over the limit that does not state its length, once the route reads it', async () => {
    const response = await appWith(limited()).request('/x', { method: 'POST', body: 'a'.repeat(80) })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION', key: 'media.errors.tooLarge' } })
  })
})
