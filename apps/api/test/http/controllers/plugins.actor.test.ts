import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/tables'
import { createUserAuth, memoryCoordination, pluginActor, publishEntry, Scheduler, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { isPluginOn, loadDevPlugins, type LoadedPlugins } from '@shadestack/core/plugins'
// The posts the probe reads and adds are the entry-probe fixture's (decision 0013: no built-in posts).
import { loadEntryProbe, resetEntryProbe } from '../../../../../shade/test/testing/fixtures/plugins/entry-probe/testing'
import { entryProbePosts } from '../../../../../shade/test/testing/fixtures/plugins/entry-probe/server/collections.generated.sql'
import { desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../../src/bootstrap/app'
import { createRuntime } from '../../../src/bootstrap/runtime'
import type { RedisPorts } from '../../../src/redis/driver'
import { memoryRedis } from '../../testing/redis'
import { baseContext } from '../../../src/http/context'
import { loadConfig } from '../../../src/config'

/*
 * A plugin acting as itself (decision 0008), end to end on the real app: core's content-probe fixture reads and adds
 * posts through the SDK's content services in its public and user routes and its job, with exactly what its
 * manifest's `uses` lists; publishing, which it does not list, is refused.
 */

const SITE = 'https://www.example.test'
const fixtures = fileURLToPath(new URL('../../../../../shade/test/testing/fixtures/plugins', import.meta.url))

describe.skipIf(!TEST_DATABASE_URL)('a plugin acting as itself (decision 0008)', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let loaded: LoadedPlugins

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevPlugins([`${fixtures}/content-probe`])
    loaded = await loadEntryProbe(test.db, { plugins: [probe!.plugin] })
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
  })
  beforeEach(async () => {
    // Each case counts its rate limits afresh: the instance's Redis, in memory.
    redis = memoryRedis()
  })

  function runtime() {
    const value = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }), { redis })
    Object.assign(value, { db: test.db, siteOrigin: async () => SITE, plugins: async () => loaded })
    const userAuth = createUserAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: value.config.userUrl, siteOrigin: async () => SITE, sendMail: async () => {} })
    Object.defineProperty(value, 'userAuth', { value: userAuth })
    return value
  }

  const call = (api: ReturnType<typeof createApp>, method: string, path: string, options: { cookie?: string, body?: unknown } = {}) => {
    const headers: Record<string, string> = { 'x-forwarded-for': '203.0.113.60', 'origin': SITE }
    if (options.cookie) headers.cookie = options.cookie
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    return api.request(`/api/v1/user${path}`, { method, headers, ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) })
  }

  const latestAudit = async () => (await test.db.select().from(tables.auditLog).orderBy(desc(tables.auditLog.createdAt)).limit(1))[0]

  it('runs a public route as the plugin’s own actor, not as nobody and not as an admin', async () => {
    const res = await call(createApp(runtime()), 'GET', '/content-probe/posts')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ total: 0, actor: { id: SYSTEM_ACTOR_ID, role: 'plugin', name: 'plugin:content-probe', plugin: 'content-probe' } })
  })

  it('lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)', async () => {
    const api = createApp(runtime())
    const created = await call(api, 'POST', '/content-probe/posts', { body: { title: 'Hello from a plugin' } })
    expect(created.status).toBe(200)
    const { id } = await created.json() as { id: string }
    expect(await latestAudit()).toMatchObject({ action: 'collections.entry-probe-posts.create', targetId: id, actorId: null, actorName: 'plugin:content-probe', actorPlugin: 'content-probe', via: 'api' })

    const publish = await call(api, 'POST', `/content-probe/posts/${id}/publish`, { body: {} })
    expect(publish.status).toBe(403)
    const [post] = await test.db.select({ status: entryProbePosts.status }).from(entryProbePosts).where(eq(entryProbePosts.id, id))
    expect(post?.status).toBe('draft')
    // Its input is still validated by core's service and its own schema.
    expect((await call(api, 'POST', '/content-probe/posts', { body: { title: '' } })).status).toBe(422)
  })

  it('runs a user route as the plugin’s actor too; the user is still no actor', async () => {
    const api = createApp(runtime())
    await test.db.delete(tables.users)
    await test.db.delete(tables.capabilitySettings).where(eq(tables.capabilitySettings.name, 'user-accounts'))
    await test.db.insert(tables.capabilitySettings).values({ name: 'user-accounts', settings: { enabled: true } })
    const headers = { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': '203.0.113.61' }
    await api.request('/api/v1/user/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: 'Vera', email: 'vera@example.test', password: 'een-lang-wachtwoord' }) })
    await test.db.update(tables.users).set({ emailVerified: true }).where(eq(tables.users.email, 'vera@example.test'))
    const signIn = await api.request('/api/v1/user/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email: 'vera@example.test', password: 'een-lang-wachtwoord' }) })
    const cookie = signIn.headers.getSetCookie().map(line => line.split(';')[0]).join('; ')
    const res = await call(api, 'GET', '/content-probe/mine', { cookie })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ actor: pluginActor('content-probe') })
  })

  it('runs its job as the plugin’s actor though the API hands jobs the system admin, so a job may not do more than uses list', async () => {
    const value = runtime()
    // What the API's runtime gives every job (core's need the system admin).
    const factory = (): ServiceContext => ({ ...baseContext(value, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'job' } })
    const [job] = loaded.schedules
    expect(job?.name).toBe('content-probe.write-post')
    const errors: unknown[] = []
    const [draft] = await test.db.select({ id: entryProbePosts.id }).from(entryProbePosts).limit(1)
    // The worker container role's scheduler (decision 0002 point 3), on leases in memory.
    const scheduler = new Scheduler({ leases: memoryCoordination().leases, holder: 'test', contextFactory: factory, isPluginOn, onError: (_name, error) => void errors.push(error) })
    scheduler.start([
      { name: job!.name, plugin: job!.plugin, timing: { intervalMs: 50 }, run: job!.run },
      // A job of the same plugin that publishes, which its uses leave out.
      { name: 'content-probe.publish', plugin: 'content-probe', timing: { intervalMs: 50 }, run: async (ctx) => {
        await publishEntry(ctx, 'entry-probe-posts', draft!.id, {})
      } }
    ])
    const written = () => test.db.select().from(tables.auditLog).where(eq(tables.auditLog.summary, 'Created post "Written by a job"'))
    try {
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline && (!(await written()).length || !errors.length)) await new Promise(resolve => setTimeout(resolve, 50))
    } finally {
      await scheduler.stop()
    }
    const [entry] = await written()
    expect(entry).toMatchObject({ actorId: null, actorName: 'plugin:content-probe', via: 'cli' })
    expect(errors[0]).toMatchObject({ code: 'FORBIDDEN' })
    const [post] = await test.db.select({ status: entryProbePosts.status }).from(entryProbePosts).where(eq(entryProbePosts.id, draft!.id))
    expect(post?.status).toBe('draft')
  })
})
