import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { pluginOfContext } from '../../../platform/context'
import { setPluginSwitch } from '../../../platform/plugins/switch'
import { createDeployTrigger } from './deploy'
import { clearRebuildTargets, registerRebuildTarget, requestRebuild, type RebuildBurst } from './rebuild'
import { createFrontend, deleteFrontend, frontendOrigins, listFrontends, updateFrontend } from './frontends'

/*
 * More than one frontend (decision 0017): listed by admins; their origins for CORS; their webhooks called on rebuild.
 */
describe.skipIf(!TEST_DATABASE_URL)('frontends', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.frontends)
  })

  const as = (role: 'admin' | 'editor'): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  it('is listed by admins, with the origin only, once per address', async () => {
    await expect(createFrontend(as('editor'), { name: 'App', address: 'https://app.example.org' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const app = await createFrontend(as('admin'), { name: 'App', address: 'https://app.example.org/home?x=1' })
    expect(app).toMatchObject({ name: 'App', origin: 'https://app.example.org', deployWebhookUrl: null, lastDeploy: null })
    await expect(createFrontend(as('admin'), { name: 'Again', address: 'https://app.example.org' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(createFrontend(as('admin'), { name: 'Bad', address: 'ftp://app.example.org' })).rejects.toMatchObject({ code: 'VALIDATION' })

    const changed = await updateFrontend(as('admin'), app.id, { name: 'Voorbeeld app', address: 'https://app.example.org', deployWebhookUrl: 'https://deploy.example.test/hook' })
    // The webhook's path usually holds a token: shown masked, and sending the mask back keeps it.
    expect(changed).toMatchObject({ name: 'Voorbeeld app', deployWebhookUrl: 'https://deploy.example.test/••••••••' })
    await updateFrontend(as('admin'), app.id, { name: 'Voorbeeld app', address: 'https://app.example.org', deployWebhookUrl: changed.deployWebhookUrl })
    expect((await test.db.select().from(tables.frontends))[0]!.deployWebhookUrl).toBe('https://deploy.example.test/hook')
    expect(await frontendOrigins(test.db)).toEqual(['https://app.example.org'])
    expect((await listFrontends(as('admin'))).map(frontend => frontend.name)).toEqual(['Voorbeeld app'])

    await deleteFrontend(as('admin'), app.id)
    await expect(deleteFrontend(as('admin'), app.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.filter(entry => entry.targetType === 'frontend').map(entry => entry.summary)).toEqual(expect.arrayContaining([expect.stringContaining('Added the frontend App'), expect.stringContaining('Removed the frontend Voorbeeld app')]))
  })

  it('calls each frontend’s webhook with a rebuild, and keeps how it went, also without a webhook of the site itself', async () => {
    const ok = await createFrontend(as('admin'), { name: 'App', address: 'https://app.example.org', deployWebhookUrl: 'https://deploy.example.test/ok' })
    const broken = await createFrontend(as('admin'), { name: 'Shop', address: 'https://shop.example.org', deployWebhookUrl: 'https://deploy.example.test/broken' })
    await createFrontend(as('admin'), { name: 'Live', address: 'https://live.example.org' })
    const called: string[] = []
    const fakeFetch = (async (url: string) => {
      called.push(url)
      return new Response('', { status: url.endsWith('/ok') ? 200 : 500, statusText: url.endsWith('/ok') ? 'OK' : 'Internal Server Error' })
    }) as unknown as typeof fetch
    const trigger = createDeployTrigger({ db: test.db, debounceMs: 10, fetch: fakeFetch, resolve: async () => ['203.0.113.10'], onError: () => {} })
    trigger.request('Published a page', null)
    await trigger.flush()

    expect(called.sort()).toEqual(['https://deploy.example.test/broken', 'https://deploy.example.test/ok'])
    const listed = await listFrontends(as('admin'))
    expect(listed.find(frontend => frontend.id === ok.id)?.lastDeploy).toMatchObject({ ok: true, error: null })
    expect(listed.find(frontend => frontend.id === broken.id)?.lastDeploy).toMatchObject({ ok: false, error: 'The webhook answered 500' })
    expect(listed.find(frontend => frontend.name === 'Live')?.lastDeploy).toBeNull()
  })

  it('calls the frontends’ webhooks, then each plugin’s rebuild target that is on, once per burst (decision 0013)', async () => {
    await createFrontend(as('admin'), { name: 'App', address: 'https://app.example.org', deployWebhookUrl: 'https://deploy.example.test/app' })
    const called: string[] = []
    const fakeFetch = (async (url: string) => {
      called.push(url)
      return new Response('', { status: 200 })
    }) as unknown as typeof fetch
    const heard: { plugin: string | null, burst: RebuildBurst }[] = []
    setPluginSwitch(['site-builder', 'off-builder', 'failing'], ['site-builder', 'failing'])
    registerRebuildTarget('failing', async () => {
      throw new Error('The site runner is down')
    })
    registerRebuildTarget('site-builder', async (ctx, burst) => {
      called.push('site-builder')
      heard.push({ plugin: pluginOfContext(ctx), burst })
    })
    registerRebuildTarget('off-builder', async () => void called.push('off-builder'))
    const errors: unknown[] = []
    try {
      const trigger = createDeployTrigger({ db: test.db, debounceMs: 10, fetch: fakeFetch, resolve: async () => ['203.0.113.10'], onError: error => void errors.push(error) })
      trigger.request('Published a page', '11111111-1111-4111-8111-111111111111')
      trigger.request('Published a post', null)
      trigger.request('Published a page', null)
      await trigger.flush()
      // The frontends first, then the plugins that are on; one failing target never stops the others.
      expect(called).toEqual(['https://deploy.example.test/app', 'site-builder'])
      expect(heard).toEqual([{ plugin: 'site-builder', burst: { reasons: ['Published a page', 'Published a post'], requestedById: '11111111-1111-4111-8111-111111111111' } }])
      expect(errors).toMatchObject([{ message: 'The site runner is down' }])
    } finally {
      clearRebuildTargets()
      setPluginSwitch([], [])
    }
  })

  it('never takes a rebuild asked for from inside a rebuild target, so a target can\'t make rebuilds loop', async () => {
    let runs = 0
    setPluginSwitch(['site-builder'], ['site-builder'])
    // A target that asks for another rebuild, through the SDK and through the context's deploy port.
    registerRebuildTarget('site-builder', async (ctx) => {
      runs++
      requestRebuild(ctx, 'again')
      ctx.deploy.request('again, directly', null)
    })
    try {
      // The API's context has the trigger itself as its deploy port.
      const trigger: ReturnType<typeof createDeployTrigger> = createDeployTrigger({ db: test.db, debounceMs: 10, fetch: (async () => new Response('')) as unknown as typeof fetch, context: () => Object.create(as('admin'), { deploy: { value: trigger } }) as ServiceContext })
      trigger.request('Published a page', null)
      await trigger.flush()
      await trigger.flush()
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(runs).toBe(1)
    } finally {
      clearRebuildTargets()
      setPluginSwitch([], [])
    }
  })
})
