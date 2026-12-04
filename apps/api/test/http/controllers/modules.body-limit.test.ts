import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { ModuleRoute } from '@shadestack/core/installed'
import { moduleBodyLimit } from '../../../src/http/controllers/modules.ts'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import { testConfig, testRuntime } from '../../testing/runtime.ts'

// A module's session route may take a larger body than the API's default (`bodyLimit`, experimental; batch E5): over
// its own limit, or over the default on a route without one, the request is refused with 413 before it is read.

const handler = async () => null
const routes = new Map<string, { plugin: string, route: ModuleRoute }>([
  ['uploads:POST /check', { plugin: 'uploads', route: { method: 'POST', path: '/check', bodyLimit: 2048, handler } }],
  ['uploads:POST /small', { plugin: 'uploads', route: { method: 'POST', path: '/small', handler } }]
])

/** A runtime whose loaded modules have these routes: all the limit reads of it. */
const runtime = Object.assign(testRuntime(), { plugins: async () => ({ plugins: [], routes, schedules: [], migrated: {} }) })

/** The modules' group as the API mounts it, behind `moduleBodyLimit`, with a default of 1 KB. */
const app = new Hono<AppEnv>()
  .onError(onError)
  .use('*', async (c, next) => {
    c.set('runtime', runtime)
    await next()
  })
  .use('/api/packages/*', moduleBodyLimit(testConfig({ BODY_LIMIT_BYTES: '1024' })))
  .post('/api/packages/:name/*', async c => c.json({ read: (await c.req.text()).length }))

const post = (path: string, size: number) =>
  app.request(path, { method: 'POST', body: 'a'.repeat(size), headers: { 'content-length': String(size) } })

describe('a plugin route\'s body limit (bodyLimit)', () => {
  it('takes a body up to the route\'s own limit, above the API\'s default', async () => {
    const response = await post('/api/packages/uploads/check', 2048)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ read: 2048 })
  })

  it('refuses a body above the route\'s own limit with 413', async () => {
    expect((await post('/api/packages/uploads/check', 2049)).status).toBe(413)
  })

  it('keeps the API\'s default on a route without one, and on a path no route has', async () => {
    expect((await post('/api/packages/uploads/small', 1024)).status).toBe(200)
    expect((await post('/api/packages/uploads/small', 1025)).status).toBe(413)
    expect((await post('/api/packages/other/check', 1025)).status).toBe(413)
  })
})
