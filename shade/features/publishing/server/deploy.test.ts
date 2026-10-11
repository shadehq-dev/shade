import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createDeployTrigger } from './deploy'
import { listDeploys, requestDeploy } from './deploys'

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

  const webhook = (url: string | null) => test.db.insert(tables.settings).values({
    id: 1,
    values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' }, deployWebhookUrl: url } as never
  })

  it('coalesces a burst of requests into one webhook call, logged', async () => {
    await webhook('https://deploy.example/hook')
    const trigger = createDeployTrigger({ db: test.db, debounceMs: 50, fetch: fakeFetch, onError: () => {} })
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
    const trigger = createDeployTrigger({ db: test.db, debounceMs: 10_000, fetch: fakeFetch, onError: error => void errors.push(error) })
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

  it('deploys on request, for roles that may', async () => {
    const trigger = createDeployTrigger({ db: test.db, debounceMs: 10_000, fetch: fakeFetch, onError: () => {} })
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
})
