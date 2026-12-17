import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { moduleOfContext } from '../../../../../kernel/context.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { eq } from 'drizzle-orm'
import { createRebuildTrigger } from '../../../../../modules/delivery/content-delivery/server/rebuild-trigger.ts'
import { rebuildPortQuiet } from '../../../../../modules/delivery/content-delivery/server/rebuild-port.ts'
import { registerServicePortsFor } from '../../../../../kernel/service-ports.ts'
import { clearRebuildTargets, registerRebuildTarget, requestRebuild, type RebuildBurst } from '../../../../../modules/delivery/content-delivery/server/rebuild.ts'
import { createFrontend, deleteFrontend, frontendOrigins, listFrontends, rebuildFrontends, updateFrontend } from '../../../../../modules/delivery/content-delivery/server/frontends.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * More than one frontend (decision 0016): listed by admins; their origins for CORS; their webhooks called on rebuild.
 */
describe('frontends', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.frontends)
  })

  const as = (role: 'admin' | 'editor'): ServiceContext => testContext(test.db, { actor: testActor(role) })

  it('is listed by admins, with the origin only, once per address', async () => {
    await expect(createFrontend(as('editor'), { name: 'App', address: 'https://app.example.org' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const app = await createFrontend(as('admin'), { name: 'App', address: 'https://app.example.org/home?x=1' })
    expect(app).toMatchObject({ name: 'App', origin: 'https://app.example.org', buildHookUrl: null, lastRebuild: null })
    await expect(createFrontend(as('admin'), { name: 'Again', address: 'https://app.example.org' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(createFrontend(as('admin'), { name: 'Bad', address: 'ftp://app.example.org' })).rejects.toMatchObject({ code: 'VALIDATION' })

    const changed = await updateFrontend(as('admin'), app.id, { name: 'Voorbeeld app', address: 'https://app.example.org', buildHookUrl: 'https://deploy.example.test/hook' })
    // The webhook's path usually holds a token: shown masked, and sending the mask back keeps it.
    expect(changed).toMatchObject({ name: 'Voorbeeld app', buildHookUrl: 'https://deploy.example.test/••••••••' })
    await updateFrontend(as('admin'), app.id, { name: 'Voorbeeld app', address: 'https://app.example.org', buildHookUrl: changed.buildHookUrl })
    expect((await test.owner.select().from(tables.frontends))[0]!.buildHookUrl).toBe('https://deploy.example.test/hook')
    expect(await frontendOrigins(test)).toEqual(['https://app.example.org'])
    expect((await listFrontends(as('admin'))).map(frontend => frontend.name)).toEqual(['Voorbeeld app'])

    await deleteFrontend(as('admin'), app.id)
    await expect(deleteFrontend(as('admin'), app.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const audit = await test.owner.select().from(tables.auditLog)
    expect(audit.filter(entry => entry.targetType === 'frontend').map(entry => entry.summary)).toEqual(expect.arrayContaining([expect.stringContaining('Added the frontend App'), expect.stringContaining('Removed the frontend Voorbeeld app')]))
  })

  it('refuses a change from a form loaded before someone else changed the frontend; a rebuild meanwhile is no change (the concurrency pass)', async () => {
    const app = await createFrontend(as('admin'), { name: 'App', address: 'https://app.example.org' })
    // A rebuild writes how it went on the frontend: that is not a change to what the form edits.
    await test.owner.insert(tables.buildHookDeliveries).values({ frontendId: app.id, status: 'sent', reasons: ['Published a page'], finishedAt: new Date() })
    const renamed = await updateFrontend(as('admin'), app.id, { name: 'Voorbeeld app', address: 'https://app.example.org', baseUpdatedAt: app.updatedAt })
    // The second admin's form, loaded before, still has the old name: its build hook save would put it back.
    await expect(updateFrontend(as('admin'), app.id, { name: 'App', address: 'https://app.example.org', buildHookUrl: 'https://deploy.example.test/hook', baseUpdatedAt: app.updatedAt }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect((await listFrontends(as('admin')))[0]).toMatchObject({ name: 'Voorbeeld app', buildHookUrl: null })
    await updateFrontend(as('admin'), app.id, { name: 'Voorbeeld app', address: 'https://app.example.org', buildHookUrl: 'https://deploy.example.test/hook', baseUpdatedAt: renamed.updatedAt })
    expect((await listFrontends(as('admin')))[0]).toMatchObject({ name: 'Voorbeeld app', buildHookUrl: 'https://deploy.example.test/••••••••' })
  })

  it('saves a build hook only over https, never the site runner’s http://…/rebuild, and keeps loading an http one stored before', async () => {
    const https = 'A build hook must start with https://'
    for (const url of ['http://deploy.example.test/hook', 'http://shade-site:8081/rebuild?token=abc']) {
      await expect(createFrontend(as('admin'), { name: 'Plain', address: 'https://plain.example.org', buildHookUrl: url }), url)
        .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'buildHookUrl', message: https }] })
    }
    const app = await createFrontend(as('admin'), { name: 'App', address: 'https://app.example.org', buildHookUrl: 'https://deploy.example.test/hook?token=abc' })
    expect(app).toMatchObject({ buildHookUrl: 'https://deploy.example.test/••••••••', buildHookProblem: null })
    // The mask sent back keeps the stored https address, which passes the same rule.
    await updateFrontend(as('admin'), app.id, { name: 'App site', address: 'https://app.example.org', buildHookUrl: app.buildHookUrl })

    // A public http build hook stored before the rule: it still loads, with its problem for the form.
    const [old] = await test.owner.insert(tables.frontends).values({ name: 'Old', origin: 'https://old.example.org', buildHookUrl: 'http://deploy.example.test/hook' }).returning()
    const listed = (await listFrontends(as('admin'))).find(frontend => frontend.id === old!.id)
    expect(listed).toMatchObject({ buildHookUrl: 'http://deploy.example.test/••••••••', buildHookProblem: 'https' })
    // Saving it again with the mask is refused by the same rule, until the hook is changed or cleared.
    await expect(updateFrontend(as('admin'), old!.id, { name: 'Old', address: 'https://old.example.org', buildHookUrl: listed!.buildHookUrl }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'buildHookUrl', message: https }] })
    expect(await updateFrontend(as('admin'), old!.id, { name: 'Old', address: 'https://old.example.org', buildHookUrl: 'https://deploy.example.test/hook' })).toMatchObject({ buildHookProblem: null })
  })

  it('fails a frontend’s build on a redirect, telling the admin where it points and to update the address, in the error log too', async () => {
    await createFrontend(as('admin'), { name: 'Moved', address: 'https://moved.example.org', buildHookUrl: 'https://deploy.example.test/hook/secret-token' })
    const send = async () => new Response(null, { status: 301, headers: { location: 'https://api.vercel.com/v1/integrations/deploy/prj_secret?token=abc' } })
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, network: { send, resolve: async () => ['8.8.8.8'] }, onError: () => {} })
    trigger.request('Published a page', null)
    await trigger.flush()

    const message = 'The build hook answered with a redirect to https://api.vercel.com. Update the build hook address to the new one.'
    const [moved] = await listFrontends(as('admin'))
    expect(moved!.lastRebuild).toMatchObject({ ok: false, error: message })
    const logged = await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.scope, 'rebuild: Moved'))
    expect(logged).toMatchObject([{ source: 'api', message }])
    expect(JSON.stringify(logged)).not.toMatch(/prj_secret|token=abc|secret-token/)
  })

  it('never lets a frontend’s build hook reach an internal address, the site runner’s /rebuild included, even when one is stored', async () => {
    // Stored past the schema (an old row, a direct write): the call refuses them all the same.
    await test.owner.insert(tables.frontends).values([
      { name: 'Runner', origin: 'https://runner.example.org', buildHookUrl: 'http://shade-site:8081/rebuild?token=abc' },
      { name: 'Inside', origin: 'https://inside.example.org', buildHookUrl: 'https://deployer.example.test/rebuild' },
      { name: 'Metadata', origin: 'https://metadata.example.org', buildHookUrl: 'https://169.254.169.254/latest' }
    ])
    const called: string[] = []
    const send = async (url: URL) => {
      called.push(url.href)
      return new Response('', { status: 200 })
    }
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, network: { send, resolve: async () => ['172.18.0.4'] }, onError: () => {} })
    trigger.request('Published a page', null)
    await trigger.flush()

    expect(called).toEqual([])
    const errors = Object.fromEntries((await listFrontends(as('admin'))).map(frontend => [frontend.name, frontend.lastRebuild]))
    expect(errors).toMatchObject({
      Runner: { ok: false, error: 'The webhook address must start with https://' },
      Inside: { ok: false, error: 'The webhook points into the server’s own network, which is not allowed here' },
      Metadata: { ok: false, error: 'The webhook points into the server’s own network, which is not allowed here' }
    })
  })

  it('calls each frontend’s webhook with a rebuild, and keeps how it went, also without a webhook of the site itself', async () => {
    const ok = await createFrontend(as('admin'), { name: 'App', address: 'https://app.example.org', buildHookUrl: 'https://deploy.example.test/ok' })
    const broken = await createFrontend(as('admin'), { name: 'Shop', address: 'https://shop.example.org', buildHookUrl: 'https://deploy.example.test/broken' })
    await createFrontend(as('admin'), { name: 'Live', address: 'https://live.example.org' })
    const called: string[] = []
    // The connection guardedFetch makes to the checked address, stood in for (nothing leaves the machine).
    const send = async (url: URL) => {
      called.push(url.href)
      return new Response('', { status: url.pathname === '/ok' ? 200 : 500, statusText: url.pathname === '/ok' ? 'OK' : 'Internal Server Error' })
    }
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, network: { send, resolve: async () => ['8.8.8.8'] }, onError: () => {} })
    trigger.request('Published a page', null)
    await trigger.flush()

    expect(called.sort()).toEqual(['https://deploy.example.test/broken', 'https://deploy.example.test/ok'])
    const listed = await listFrontends(as('admin'))
    expect(listed.find(frontend => frontend.id === ok.id)?.lastRebuild).toMatchObject({ ok: true, error: null })
    expect(listed.find(frontend => frontend.id === broken.id)?.lastRebuild).toMatchObject({ ok: false, error: 'The webhook answered 500' })
    expect(listed.find(frontend => frontend.name === 'Live')?.lastRebuild).toBeNull()
  })

  it('throws when the frontends can’t be read, never taking a database failure for “no frontends” (mess review 4d)', async () => {
    const gone = await createTestDatabase()
    await gone.drop()
    await expect(rebuildFrontends(gone.db, { reasons: ['Published a page'], requestedById: null })).rejects.toThrow()
  })

  it('puts a database failure of the frontends in onError, and still runs the modules’ rebuild targets', async () => {
    const gone = await createTestDatabase()
    await gone.drop()
    const called: string[] = []
    setInstalledModuleSwitch(['site-builder'], ['site-builder'])
    registerRebuildTarget('site-builder', async () => void called.push('site-builder'))
    const errors: unknown[] = []
    try {
      const trigger = createRebuildTrigger({ db: gone.db, debounceMs: 10, context: () => as('admin'), pending: async () => false, onError: error => void errors.push(error) })
      trigger.request('Published a page', null)
      await trigger.flush()
      expect(called).toEqual(['site-builder'])
      expect(errors.length).toBeGreaterThan(0)
    } finally {
      clearRebuildTargets()
      setInstalledModuleSwitch([], [])
    }
  })

  it('calls the frontends’ webhooks, then each plugin’s rebuild target that is on, once per burst (decision 0012)', async () => {
    await createFrontend(as('admin'), { name: 'App', address: 'https://app.example.org', buildHookUrl: 'https://deploy.example.test/app' })
    // The editor who asked first: the build hooks' log keeps who, so it is a team member.
    await test.owner.insert(tables.teamMembers).values({ id: '11111111-1111-4111-8111-111111111111', email: 'anna@example.org', name: 'Anna', role: 'editor' }).onConflictDoNothing()
    const called: string[] = []
    const send = async (url: URL) => {
      called.push(url.href)
      return new Response('', { status: 200 })
    }
    const heard: { plugin: string | null, burst: RebuildBurst }[] = []
    setInstalledModuleSwitch(['site-builder', 'off-builder', 'failing'], ['site-builder', 'failing'])
    registerRebuildTarget('failing', async () => {
      throw new Error('The site runner is down')
    })
    registerRebuildTarget('site-builder', async (ctx, burst) => {
      called.push('site-builder')
      heard.push({ plugin: moduleOfContext(ctx), burst })
    })
    registerRebuildTarget('off-builder', async () => void called.push('off-builder'))
    const errors: unknown[] = []
    try {
      const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, network: { send, resolve: async () => ['8.8.8.8'] }, onError: error => void errors.push(error) })
      trigger.request('Published a page', '11111111-1111-4111-8111-111111111111')
      trigger.request('Published a post', null)
      trigger.request('Published a page', null)
      await trigger.flush()
      // The frontends first, then the modules that are on; one failing target never stops the others.
      expect(called).toEqual(['https://deploy.example.test/app', 'site-builder'])
      expect(heard).toEqual([{ plugin: 'site-builder', burst: { reasons: ['Published a page', 'Published a post'], requestedById: '11111111-1111-4111-8111-111111111111' } }])
      expect(errors).toMatchObject([{ message: 'The site runner is down' }])
      expect(await test.owner.select().from(tables.buildHookDeliveries)).toMatchObject([{ status: 'sent', reasons: ['Published a page', 'Published a post'], requestedById: '11111111-1111-4111-8111-111111111111' }])
    } finally {
      clearRebuildTargets()
      setInstalledModuleSwitch([], [])
    }
  })

  it('never takes a rebuild asked for from inside a rebuild target, so a target can\'t make rebuilds loop', async () => {
    let runs = 0
    setInstalledModuleSwitch(['site-builder'], ['site-builder'])
    // A target that asks for another rebuild, through the SDK and through the context's rebuild port.
    registerRebuildTarget('site-builder', async (ctx) => {
      runs++
      requestRebuild(ctx, 'again')
      // RS10f: the context's rebuild port is the registry's; inside a target it takes nothing.
      rebuildPortQuiet(ctx).request('again, directly', null)
    })
    try {
      // The API's context has the trigger itself as its rebuild port (registered for the context the burst runs with).
      const trigger: ReturnType<typeof createRebuildTrigger> = createRebuildTrigger({ db: test.db, debounceMs: 10, network: { send: async () => new Response('') }, context: () => registerServicePortsFor(as('admin'), { rebuild: trigger }) })
      trigger.request('Published a page', null)
      await trigger.flush()
      await trigger.flush()
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(runs).toBe(1)
    } finally {
      clearRebuildTargets()
      setInstalledModuleSwitch([], [])
    }
  })
})
