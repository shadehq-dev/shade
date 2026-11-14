import { createApiToken, createFrontend, createTeamMember, listFrontends, noopHooks, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import { cameThroughCdn } from '../../../src/http/controllers/purge-targets.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { testRuntime } from '../../testing/runtime.ts'

/*
 * Purging frontends' caches (decision 0017 point 11): a core frontend's builder reports its builds at
 * `/api/frontends/:id/builds/report` with a build token, as the website's builder does; and the "no purge" warning's
 * hint that a CDN is in front.
 */
describe('a CDN in front (the "no purge" warning)', () => {
  it('reads the headers a CDN adds to what it forwards', () => {
    expect(cameThroughCdn(new Headers({ 'cf-ray': '8a1b2c3d4e5f-AMS' }))).toBe(true)
    expect(cameThroughCdn(new Headers({ 'cdn-loop': 'Fastly' }))).toBe(true)
    expect(cameThroughCdn(new Headers({ 'x-amz-cf-id': 'abc' }))).toBe(true)
    expect(cameThroughCdn(new Headers({ 'x-forwarded-for': '203.0.113.9', 'via': '1.1 caddy' }))).toBe(false)
  })
})

describe.skipIf(!TEST_DATABASE_URL)('a frontend’s build report (decision 0017 point 11.2)', () => {
  let test: TestDatabase
  let api: ReturnType<typeof createApp>
  let system: ServiceContext
  const tokens = { build: '', read: '' }

  beforeAll(async () => {
    test = await createTestDatabase()
    const runtime = testRuntime({}, { redis: memoryRedis() })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test' })
    api = createApp(runtime)
    system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const owner = await createTeamMember(system, { email: 'builder@example.test', name: 'Builder', role: 'admin', password: 'a-long-enough-password' })
    tokens.build = (await createApiToken(system, { name: 'App builder', kind: 'build', userId: owner.id })).raw
    tokens.read = (await createApiToken(system, { name: 'App', kind: 'read', userId: owner.id })).raw
  })
  afterAll(async () => {
    await test.drop()
  })

  const report = (id: string, token: string | null, body: unknown) => api.request(`/api/frontends/${id}/builds/report`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  })

  it('takes a build token only, and keeps the outcome beside the frontend’s last rebuild', async () => {
    const app = await createFrontend(system, { name: 'App', address: 'https://app.example.test', buildHookUrl: 'https://deploy.example.test/hook' })
    expect((await report(app.id, null, { ok: true })).status).toBe(401)
    expect((await report(app.id, tokens.read, { ok: true })).status).toBe(403)
    expect((await report(app.id, tokens.build, { ok: 'yes' })).status).toBe(422)
    expect((await report('00000000-0000-4000-8000-0000000000a1', tokens.build, { ok: true })).status).toBe(404)

    const failed = await report(app.id, tokens.build, { ok: false, error: 'next build exited with 1' })
    expect(failed.status).toBe(200)
    expect(await failed.json()).toMatchObject({ id: app.id, lastBuild: { ok: false, error: 'next build exited with 1' } })
    expect((await report(app.id, tokens.build, { ok: true })).status).toBe(200)
    expect((await listFrontends(system))[0]).toMatchObject({ lastBuild: { ok: true, error: null } })
  })
})
