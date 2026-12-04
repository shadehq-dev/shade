import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/testing'
import { moduleActor, publishEntry, Scheduler, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { memoryCoordination } from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { isInstalledModuleOn, loadDevModules, type LoadedModules } from '@shadestack/core/installed'
// The posts the probe reads and adds are the entry-probe fixture's (decision 0012: no built-in posts).
import { loadEntryProbe, resetEntryProbe } from '../../../../../shade/test/testing/fixtures/modules/entry-probe/testing.ts'
import { entryProbePosts } from '../../../../../shade/test/testing/fixtures/modules/entry-probe/server/collections.generated.sql.ts'
import { desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { baseContext } from '../../../src/http/context.ts'
import { testRuntimeOn } from '../../testing/app.ts'
import { signUpAccount } from '../../testing/auth.ts'

/*
 * A module acting as itself (decision 0011), end to end on the real app: core's content-probe fixture reads and adds
 * posts through the SDK's content services in its public and user routes and its job, with exactly what its
 * manifest's `uses` lists; publishing, which it does not list, is refused.
 */

const SITE = 'https://www.example.test'
const fixtures = fileURLToPath(new URL('../../../../../shade/test/testing/fixtures/modules', import.meta.url))

describe('a plugin acting as itself (decision 0011)', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let loaded: LoadedModules

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevModules([`${fixtures}/content-probe`])
    loaded = await loadEntryProbe(test, { plugins: [probe!.plugin] })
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
    return testRuntimeOn(test.db, { redis, site: SITE, plugins: loaded, accountAuth: true })
  }

  const call = (api: ReturnType<typeof createApp>, method: string, path: string, options: { cookie?: string, body?: unknown } = {}) => {
    const headers: Record<string, string> = { 'x-forwarded-for': '203.0.113.60', 'origin': SITE }
    if (options.cookie) headers.cookie = options.cookie
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    return api.request(`/api/v1/account${path}`, { method, headers, ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) })
  }

  const latestAudit = async () => (await test.owner.select().from(tables.auditLog).orderBy(desc(tables.auditLog.createdAt)).limit(1))[0]

  it('runs a public route as the plugin’s own actor, not as nobody and not as an admin', async () => {
    const res = await call(createApp(runtime()), 'GET', '/content-probe/posts')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ total: 0, actor: { id: SYSTEM_ACTOR_ID, role: 'package', name: 'package:content-probe', plugin: 'content-probe' } })
  })

  it('lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)', async () => {
    const api = createApp(runtime())
    const created = await call(api, 'POST', '/content-probe/posts', { body: { title: 'Hello from a plugin' } })
    expect(created.status).toBe(200)
    const { id } = await created.json() as { id: string }
    expect(await latestAudit()).toMatchObject({ action: 'collections.entry-probe-posts.create', targetId: id, actorId: null, actorName: 'package:content-probe', actorModule: 'content-probe', via: 'api' })

    const publish = await call(api, 'POST', `/content-probe/posts/${id}/publish`, { body: {} })
    expect(publish.status).toBe(403)
    const [post] = await test.owner.select({ status: entryProbePosts.status }).from(entryProbePosts).where(eq(entryProbePosts.id, id))
    expect(post?.status).toBe('draft')
    // Its input is still validated by core's service and its own schema.
    expect((await call(api, 'POST', '/content-probe/posts', { body: { title: '' } })).status).toBe(422)
  })

  it('runs a user route as the plugin’s actor too; the user is still no actor', async () => {
    const api = createApp(runtime())
    await test.owner.delete(tables.accounts)
    await test.owner.delete(tables.providerSettings).where(eq(tables.providerSettings.name, 'accounts'))
    await test.owner.insert(tables.providerSettings).values({ name: 'accounts', settings: { enabled: true } })
    const { cookie } = await signUpAccount(api.request.bind(api), test.db, 'vera@example.test', { 'origin': SITE, 'x-forwarded-for': '203.0.113.61' }, 'Vera')
    const res = await call(api, 'GET', '/content-probe/mine', { cookie })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ actor: moduleActor('content-probe') })
  })

  it('runs its job as the plugin’s actor though the API hands jobs the system admin, so a job may not do more than uses list', async () => {
    const value = runtime()
    // What the API's runtime gives every job (core's need the system admin).
    const factory = (): ServiceContext => ({ ...baseContext(value, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'job' } })
    const [job] = loaded.schedules
    expect(job?.name).toBe('content-probe.write-post')
    const errors: unknown[] = []
    const [draft] = await test.owner.select({ id: entryProbePosts.id }).from(entryProbePosts).limit(1)
    // The worker container role's scheduler (decision 0004 point 3), on leases in memory.
    const scheduler = new Scheduler({ leases: memoryCoordination().leases, holder: 'test', contextFactory: factory, isInstalledModuleOn, onError: (_name, error) => void errors.push(error) })
    scheduler.start([
      { name: job!.name, plugin: job!.plugin, timing: { intervalMs: 50 }, run: job!.run },
      // A job of the same module that publishes, which its uses leave out.
      { name: 'content-probe.publish', plugin: 'content-probe', timing: { intervalMs: 50 }, run: async (ctx) => {
        await publishEntry(ctx, 'entry-probe-posts', draft!.id, {})
      } }
    ])
    const written = () => test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.summary, 'Created post "Written by a job"'))
    try {
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline && (!(await written()).length || !errors.length)) await new Promise(resolve => setTimeout(resolve, 50))
    } finally {
      await scheduler.stop()
    }
    const [entry] = await written()
    expect(entry).toMatchObject({ actorId: null, actorName: 'package:content-probe', via: 'cli' })
    expect(errors[0]).toMatchObject({ code: 'FORBIDDEN' })
    const [post] = await test.owner.select({ status: entryProbePosts.status }).from(entryProbePosts).where(eq(entryProbePosts.id, draft!.id))
    expect(post?.status).toBe('draft')
  })
})
