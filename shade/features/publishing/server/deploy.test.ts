import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createDeployTrigger } from './deploy'
import { listDeploys, reportBuild, requestDeploy } from './deploys'

describe.skipIf(!TEST_DATABASE_URL)('deploy trigger', () => {
  let test: TestDatabase
  let calls: string[]
  let answer: number

  beforeEach(async () => {
    test = await createTestDatabase()
    calls = []
    answer = 200
  })
  afterEach(async () => {
    vi.useRealTimers()
    await test.drop()
  })

  const fakeFetch = (async (url: string | URL) => {
    calls.push(String(url))
    return new Response(null, { status: answer })
  }) as typeof fetch

  const publicHost = async () => ['203.0.113.10']

  const webhook = (url: string | null) => test.db.insert(tables.settings).values({
    id: 1,
    values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' }, deployWebhookUrl: url } as never
  })

  it('coalesces a burst of requests into one webhook call, logged', async () => {
    await webhook('https://deploy.example/hook')
    const trigger = createDeployTrigger({ db: test.db, debounceMs: 50, fetch: fakeFetch, resolve: publicHost, onError: () => {} })
    trigger.request('publish page "about"', null)
    trigger.request('publish page "home"', null)
    trigger.request('publish page "about"', null)
    await new Promise(resolve => setTimeout(resolve, 120))
    await trigger.flush()
    expect(calls).toEqual(['https://deploy.example/hook'])
    const [row] = await test.db.select().from(tables.deploys)
    expect(row).toMatchObject({ status: 'sent', responseStatus: 200, reasons: ['publish page "about"', 'publish page "home"'] })
    expect(row!.finishedAt).not.toBeNull()
  })

  it('logs failures, and does nothing without a webhook', async () => {
    const errors: unknown[] = []
    const trigger = createDeployTrigger({ db: test.db, debounceMs: 10_000, fetch: fakeFetch, resolve: publicHost, onError: error => void errors.push(error) })
    trigger.request('no webhook yet', null)
    await trigger.flush()
    expect(calls).toEqual([])
    expect(await test.db.select().from(tables.deploys)).toEqual([])

    await webhook('https://deploy.example/hook')
    answer = 500
    trigger.request('publish', null)
    await trigger.flush()
    const [row] = await test.db.select().from(tables.deploys)
    expect(row).toMatchObject({ status: 'failed', responseStatus: 500 })
    expect(errors).toHaveLength(1)
  })

  it('calls an internal address only for the site runner\'s /rebuild', async () => {
    const trigger = createDeployTrigger({ db: test.db, debounceMs: 10_000, fetch: fakeFetch, resolve: async () => ['172.18.0.4'], onError: () => {} })
    await webhook('http://shade-site:8081/rebuild?token=geheim')
    trigger.request('publish', null)
    await trigger.flush()
    expect(calls).toEqual(['http://shade-site:8081/rebuild?token=geheim'])

    // Any other path into the server's own network is refused, and logged as a failed deploy.
    await test.db.update(tables.settings).set({ values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' }, deployWebhookUrl: 'http://shade-api:4000/api/users' } as never })
    trigger.request('publish again', null)
    await trigger.flush()
    expect(calls).toHaveLength(1)
    const rows = await test.db.select().from(tables.deploys)
    expect(rows.find(row => row.reasons[0] === 'publish again')).toMatchObject({ status: 'failed', error: 'The webhook points into the server’s own network, which is not allowed here' })
  })

  it('deploys on request, for roles that may', async () => {
    const trigger = createDeployTrigger({ db: test.db, debounceMs: 10_000, fetch: fakeFetch, resolve: publicHost, onError: () => {} })
    const ctx = (role: 'admin' | 'ai'): ServiceContext => ({
      db: test.db,
      actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
      via: 'admin',
      get storage(): never {
        throw new Error('unused')
      },
      deploy: trigger,
      hooks: noopHooks
    })
    await expect(requestDeploy(ctx('admin'))).rejects.toMatchObject({ code: 'VALIDATION' })
    await webhook('https://deploy.example/hook')
    await expect(requestDeploy(ctx('ai'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await requestDeploy(ctx('admin'))
    expect(calls).toHaveLength(1)
    expect((await listDeploys(ctx('admin'), { page: 1, perPage: 5 } as never)).items).toMatchObject([{ status: 'sent', reasons: ['manual deploy'] }])
  })

  it('records the build report on the deploys sent before the build started', async () => {
    // The site runner's build token: reads, and reports builds.
    const ctx = (role: 'admin' | 'editor' | 'ai' | null, scope: 'build' | 'read' | 'session' = 'build'): ServiceContext => ({
      db: test.db,
      actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'Site build', ...(scope !== 'session' ? { readOnly: true as const } : {}), ...(scope === 'build' ? { build: true as const } : {}) } : null,
      via: 'api',
      get storage(): never {
        throw new Error('unused')
      },
      deploy: { request: () => {}, flush: async () => {} },
      hooks: noopHooks
    })
    const at = (minutes: number) => new Date(Date.UTC(2026, 9, 11, 10, minutes))
    await test.db.insert(tables.deploys).values([
      { status: 'sent', reasons: ['early'], createdAt: at(0) },
      { status: 'failed', reasons: ['webhook down'], createdAt: at(1) },
      { status: 'sent', reasons: ['during the build'], createdAt: at(5) }
    ])
    await expect(reportBuild(ctx('ai'), { ok: true, startedAt: at(2).toISOString() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(reportBuild(ctx(null), { ok: true, startedAt: at(2).toISOString() })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    // A plain read token or a signed-in admin may not report a build.
    await expect(reportBuild(ctx('admin', 'read'), { ok: true, startedAt: at(2).toISOString() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(reportBuild(ctx('admin', 'session'), { ok: true, startedAt: at(2).toISOString() })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // The build started at 10:02 took the first deploy only; a webhook that failed was never sent.
    expect(await reportBuild(ctx('editor'), { ok: false, error: 'astro build exited with 1', startedAt: at(2).toISOString() })).toEqual({ deploys: 1 })
    const items = (await listDeploys(ctx('admin'), { page: 1, perPage: 5 } as never)).items
    expect(items.map(item => [item.reasons[0], item.buildStatus, item.buildError])).toEqual([
      ['during the build', null, null],
      ['webhook down', null, null],
      ['early', 'failed', 'astro build exited with 1']
    ])
    // The next build takes the rest; reports never overwrite an earlier outcome.
    expect(await reportBuild(ctx('editor'), { ok: true, startedAt: at(6).toISOString() })).toEqual({ deploys: 1 })
    const after = (await listDeploys(ctx('admin'), { page: 1, perPage: 5 } as never)).items
    expect(after.map(item => item.buildStatus)).toEqual(['succeeded', null, 'failed'])
    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'deploy.report'))
    expect(audit.map(entry => entry.summary).sort()).toEqual(['Build failed: astro build exited with 1 (1 deploy)', 'Build succeeded (1 deploy)'])
  })

  it('reads a deploy cut off during its webhook call as failed', async () => {
    const ctx: ServiceContext = {
      db: test.db,
      actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Editor' },
      via: 'admin',
      get storage(): never {
        throw new Error('unused')
      },
      deploy: { request: () => {}, flush: async () => {} },
      hooks: noopHooks
    }
    await test.db.insert(tables.deploys).values([
      { status: 'pending', reasons: ['before a restart'], createdAt: new Date(Date.now() - 5 * 60_000) },
      { status: 'pending', reasons: ['under way'], createdAt: new Date() }
    ])
    const items = (await listDeploys(ctx, { page: 1, perPage: 5 } as never)).items
    expect(items.map(item => [item.reasons[0], item.status, item.error])).toEqual([
      ['under way', 'pending', null],
      ['before a restart', 'failed', 'Interrupted: the CMS stopped during the webhook call']
    ])
  })
})
