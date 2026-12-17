import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { mediaFilesDeleted } from '../../../../../modules/media/media/server/deleted-files.ts'
import { createFrontend, listFrontends, reportFrontendBuild } from '../../../../../modules/delivery/content-delivery/server/frontends.ts'
import { CLOUDFLARE_PER_CALL } from '../../../../../modules/delivery/content-delivery/server/purge/cloudflare.ts'
import {
  clearCachesNow,
  createPurgeTarget,
  deletePurgeTarget,
  listPurgeTargets,
  MIN_GAP_MS,
  PURGE_RETRIES,
  purgeAfterBurst,
  purgeQueue,
  purgeSiteCaches,
  setPurgeSeams,
  testPurgeTarget
} from '../../../../../modules/delivery/content-delivery/server/purge-targets.ts'
import { createRebuildTrigger } from '../../../../../modules/delivery/content-delivery/server/rebuild-trigger.ts'
import '../../../../../modules/delivery/content-delivery/server/entity.ts'
import { descriptorEntityRecord, entityServiceOf, patchEntityRecord } from '../../../../../modules/content/entries/server/entities.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { signWebhook } from '../../../../../kernel/post-webhook.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import { useBreakers } from '../../../../../kernel/breaker.ts'
import { QUEUE_VISIBILITY_MS } from '../../../../../kernel/queue/consumer.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { log } from '../../../../../kernel/log.ts'
import type { OutboundRequest } from '../../../../../kernel/outbound.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { registerServicePortsFor } from '../../../../../kernel/service-ports.ts'
import type { FilesDriver } from '../../../../../kernel/ports.ts'
import { createVault } from '../../../../../kernel/vault.ts'

/*
 * Purging frontends' HTTP caches on publish (decision 0016 point 11): purge targets with Cloudflare and the purge
 * webhook, a fake Cloudflare and a fake receiver on the network's seam; the moments (burst, a builder's `succeeded`
 * report, a deleted media file, Clear cache now), merged into one purge a minute per target; failures kept and never
 * thrown; the token never returned.
 */

const ZONE = '0123456789abcdef0123456789abcdef'
const TOKEN = 'cf-token-only-cache-purge-0123456789'

/** What the fake Cloudflare and the fake receiver got, and how they answer. */
const received: { url: string, headers: Record<string, string>, body: string }[] = []
let answer: { status: number, body?: unknown } = { status: 200, body: { success: true } }

describe('purging frontends\' caches (decision 0016 point 11)', () => {
  let test: TestDatabase
  const vault = createVault('purge-test-secret-0123456789abcdef-0123456789')

  beforeAll(async () => {
    test = await createTestDatabase()
    setPurgeSeams({
      resolve: async host => (host === 'inside.example' ? ['10.0.0.5'] : ['8.8.8.8']),
      send: async (url: URL, request: OutboundRequest) => {
        received.push({ url: url.toString(), headers: Object.fromEntries(request.headers.entries()), body: new TextDecoder().decode(request.body ?? new Uint8Array()) })
        return new Response(answer.body === undefined ? '' : JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
      }
    })
  })
  afterAll(async () => {
    setPurgeSeams({})
    await test.drop()
  })
  beforeEach(async () => {
    useBreakers(null)
    received.length = 0
    answer = { status: 200, body: { success: true } }
    await test.owner.delete(tables.purgeTargets)
    await test.owner.delete(tables.frontends)
    await test.owner.delete(tables.queueOutbox)
    await test.owner.delete(tables.errorLog)
  })

  // RS10f: the service ports are registered with the kernel for the context, not fields of it.
  const ctx = (actor: Actor | null = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => registerServicePortsFor({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    vault
  } as ServiceContext, {
    files: { url: (key: string) => `https://media.example.org/${key}` } as unknown as FilesDriver,
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const admin = () => ctx()
  const editor = () => ctx({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Editor' })
  /** A build token's actor: reads, and reports builds. */
  const builder = () => ctx({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Builder', token: { kind: 'build', actions: [] } })
  const system = () => ctx({ id: SYSTEM_ACTOR_ID, role: 'system', name: 'System' })
  // A build or a deleted file is an event, which the purge hears on the worker and turns into purge jobs (decision
  // 0014): two rounds of queued work, as the worker runs them.
  const runAll = async () => {
    for (let round = 0; round < 5 && (await runQueuedJobs(system())).length; round++);
  }

  const cloudflareTarget = (fronts: 'site' | 'api' | 'media' = 'site', name = 'Cloudflare') => createPurgeTarget(admin(), { name, fronts, driver: 'cloudflare', cdnId: ZONE.toUpperCase(), token: TOKEN })
  const bodies = () => received.map(call => JSON.parse(call.body) as Record<string, unknown>)
  const row = async (id: string) => (await test.owner.select().from(tables.purgeTargets).where(eq(tables.purgeTargets.id, id)))[0]!
  /** Lets the minute since a target's last purge pass. */
  const aMinuteLater = async (id: string) => test.owner.update(tables.purgeTargets).set({ lastPurgeAt: new Date(Date.now() - MIN_GAP_MS - 1000) }).where(eq(tables.purgeTargets.id, id))

  it('is added and removed by admins only, the token sealed and never returned, audited as a settings change', async () => {
    await expect(createPurgeTarget(editor(), { name: 'CF', fronts: 'site', driver: 'cloudflare', cdnId: ZONE, token: TOKEN })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createPurgeTarget(admin(), { name: 'CF', fronts: 'site', driver: 'cloudflare', cdnId: 'zone', token: 'short' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: expect.arrayContaining([expect.objectContaining({ path: 'cdnId' }), expect.objectContaining({ path: 'token' })]) })
    await expect(createPurgeTarget(admin(), { name: 'Hook', fronts: 'site', driver: 'webhook', url: 'http://cache.example.org/purge' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'url' })] })
    await expect(createPurgeTarget(admin(), { name: 'App', fronts: 'frontend', frontendId: '00000000-0000-4000-8000-0000000000a1', driver: 'cloudflare', cdnId: ZONE, token: TOKEN }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'frontendId' })] })

    const created = await cloudflareTarget()
    expect(created.secret).toBeNull()
    expect(created.target).toMatchObject({ name: 'Cloudflare', fronts: 'site', driver: 'cloudflare', cdnId: ZONE, tokenSaved: true, lastPurge: null })
    // Never returned, never stored in the clear.
    const listed = await listPurgeTargets(admin())
    expect(JSON.stringify([created, listed])).not.toContain(TOKEN)
    const stored = await row(created.target.id)
    expect(stored.tokenSealed).not.toContain(TOKEN)
    expect(vault.open(stored.tokenSealed)).toBe(TOKEN)
    await expect(listPurgeTargets(editor())).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await expect(deletePurgeTarget(editor(), created.target.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await deletePurgeTarget(admin(), created.target.id)
    await expect(deletePurgeTarget(admin(), created.target.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const audit = (await test.owner.select().from(tables.auditLog)).filter(entry => entry.targetType === 'purge-target')
    expect(audit.map(entry => [entry.action, entry.summary])).toEqual(expect.arrayContaining([
      ['settings.update', 'Added the purge target Cloudflare (cloudflare, site)'],
      ['settings.update', 'Removed the purge target Cloudflare']
    ]))
  })

  it('adds Fastly by service and Netlify by site, each id checked in its own shape, and purges them through the queue', async () => {
    const SERVICE = 'SU1Z0isxPaozGVKXdv0eY'
    const SITE = '3970e0fe-8564-4903-9a55-c5f8de49fb8b'
    await expect(createPurgeTarget(admin(), { name: 'Fastly', fronts: 'site', driver: 'fastly', cdnId: 'not a service', token: TOKEN }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'cdnId', key: 'contentDelivery.errors.serviceId' })] })
    await expect(createPurgeTarget(admin(), { name: 'Netlify', fronts: 'site', driver: 'netlify', cdnId: 'my-site', token: 'short' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'cdnId', key: 'contentDelivery.errors.siteId' }), expect.objectContaining({ path: 'token' })] })

    // Fastly's service id keeps its case; Netlify's site id is a UUID, kept in lower case. Neither keeps an address.
    const fastlyTarget = await createPurgeTarget(admin(), { name: 'Fastly', fronts: 'site', driver: 'fastly', cdnId: SERVICE, token: TOKEN, url: 'https://ignored.example.org' })
    const netlifyTarget = await createPurgeTarget(admin(), { name: 'Netlify', fronts: 'api', driver: 'netlify', cdnId: SITE.toUpperCase(), token: TOKEN })
    expect(fastlyTarget).toMatchObject({ secret: null, target: { driver: 'fastly', cdnId: SERVICE, url: null, tokenSaved: true } })
    expect(netlifyTarget).toMatchObject({ secret: null, target: { driver: 'netlify', cdnId: SITE, url: null, tokenSaved: true } })
    expect(JSON.stringify(await listPurgeTargets(admin()))).not.toContain(TOKEN)

    answer = { status: 202 }
    await clearCachesNow(admin())
    await runQueuedJobs(system())
    expect(received.map(call => call.url).sort()).toEqual(['https://api.fastly.com/service/SU1Z0isxPaozGVKXdv0eY/purge_all', 'https://api.netlify.com/api/v1/purge'])
    expect(received.find(call => call.url.includes('fastly'))!.headers['fastly-key']).toBe(TOKEN)
    expect(JSON.parse(received.find(call => call.url.includes('netlify'))!.body)).toEqual({ site_id: SITE, cache_tags: ['shade-routes'] })
    expect((await listPurgeTargets(admin())).map(target => target.lastPurge)).toEqual([expect.objectContaining({ ok: true, status: 202 }), expect.objectContaining({ ok: true, status: 202 })])
  })

  it('purges Cloudflare by host, tag and URL on its own fixed host with the token, at most 30 values a call', async () => {
    const { target } = await cloudflareTarget('media')
    const urls = Array.from({ length: CLOUDFLARE_PER_CALL * 2 + 10 }, (_, index) => `https://media.example.org/media/${index}.jpg`)
    await mediaFilesDeleted(ctx(), urls.map(url => url.replace('https://media.example.org/', '')))
    await runAll()

    expect(received.map(call => call.url)).toEqual(Array(3).fill(`https://api.cloudflare.com/client/v4/zones/${ZONE}/purge_cache`))
    expect(received.every(call => call.headers.authorization === `Bearer ${TOKEN}`)).toBe(true)
    expect(bodies().map(body => (body.files as string[]).length)).toEqual([30, 30, 10])
    expect(bodies().flatMap(body => body.files as string[])).toEqual(urls)
    expect(await listPurgeTargets(admin())).toMatchObject([{ id: target.id, waiting: false, lastPurge: { ok: true, error: null, status: 200 } }])

    // Everything on the site's host, and the API's tag: one kind per call, as Cloudflare asks.
    received.length = 0
    await cloudflareTarget('api', 'API')
    await aMinuteLater(target.id)
    await clearCachesNow(admin())
    await runQueuedJobs(system())
    expect(bodies()).toEqual(expect.arrayContaining([{ hosts: ['media.example.org'] }, { tags: ['shade-routes'] }]))
  })

  it('signs the purge webhook as outgoing webhooks are signed, naming the hosts, tags and URLs, and shows its secret once', async () => {
    const created = await createPurgeTarget(admin(), { name: 'Varnish', fronts: 'api', driver: 'webhook', url: 'https://cache.example.org/purge' })
    expect(created.secret).toMatch(/^whsec_/)
    expect(JSON.stringify(await listPurgeTargets(admin()))).not.toContain(created.secret!)

    await purgeAfterBurst(system())
    await runQueuedJobs(system())
    expect(received).toHaveLength(1)
    const [call] = received
    expect(call!.url).toBe('https://cache.example.org/purge')
    expect(JSON.parse(call!.body)).toMatchObject({ type: 'cache.purge', data: { hosts: [], tags: ['shade-routes'], urls: [] } })
    expect(call!.headers['webhook-id']).toMatch(/^purge_/)
    expect(call!.headers['webhook-signature']).toBe(signWebhook(created.secret!, call!.headers['webhook-id']!, Number(call!.headers['webhook-timestamp']), call!.body))
  })

  it('gives a try less time than a claim lasts, so the worker starts with the queue', () => {
    expect(purgeQueue.timeoutMs).toBeLessThan(QUEUE_VISIBILITY_MS)
  })

  it('merges a burst of publishes into one purge, and sends at most one a minute per target', async () => {
    const { target } = await cloudflareTarget('api')
    for (let burst = 0; burst < 5; burst++) await purgeAfterBurst(system())
    await runQueuedJobs(system())
    expect(bodies()).toEqual([{ tags: ['shade-routes'] }])

    // Within the minute: the next burst waits for it, and so does every burst after it.
    received.length = 0
    await purgeAfterBurst(system())
    await purgeAfterBurst(system())
    await runQueuedJobs(system())
    expect(received).toEqual([])
    expect((await listPurgeTargets(admin()))[0]).toMatchObject({ waiting: true })
    await aMinuteLater(target.id)
    await runQueuedJobs(system(), 1, new Date(Date.now() + MIN_GAP_MS + 1000))
    expect(bodies()).toEqual([{ tags: ['shade-routes'] }])
    expect((await listPurgeTargets(admin()))[0]).toMatchObject({ waiting: false })
  })

  it('purges with the rebuild burst only the API and frontends without a build hook; one with a builder after its report succeeded, not failed', async () => {
    const live = await createFrontend(admin(), { name: 'Live', address: 'https://live.example.org' })
    const built = await createFrontend(admin(), { name: 'Built', address: 'https://built.example.org', buildHookUrl: 'https://deploy.example.org/hook' })
    await createPurgeTarget(admin(), { name: 'Live CDN', fronts: 'frontend', frontendId: live.id, driver: 'cloudflare', cdnId: ZONE, token: TOKEN })
    await createPurgeTarget(admin(), { name: 'Built CDN', fronts: 'frontend', frontendId: built.id, driver: 'cloudflare', cdnId: ZONE, token: TOKEN })
    await cloudflareTarget('site', 'Site CDN')

    // The burst calls the build hooks and queues its purges (the trigger's own step); the build hook's answer is OK.
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, network: { send: async () => new Response(''), resolve: async () => ['8.8.8.8'] }, context: () => system(), onError: () => {} })
    trigger.request('publish', null)
    await trigger.flush()
    await runQueuedJobs(system())
    expect(bodies()).toEqual([{ hosts: ['live.example.org'] }])

    // The builder reports a failed build: the frontend shows it, nothing is purged.
    received.length = 0
    await expect(reportFrontendBuild(admin(), built.id, { ok: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await reportFrontendBuild(builder(), built.id, { ok: false, error: 'astro build exited with 1' })
    await runQueuedJobs(system())
    expect(received).toEqual([])
    expect((await listFrontends(admin())).find(frontend => frontend.id === built.id)).toMatchObject({ lastBuild: { ok: false, error: 'astro build exited with 1' } })

    // Then a build that worked: its own cache is purged, everything on its host.
    await reportFrontendBuild(builder(), built.id, { ok: true })
    await runAll()
    expect(bodies()).toEqual([{ hosts: ['built.example.org'] }])
    expect((await listFrontends(admin())).find(frontend => frontend.id === built.id)).toMatchObject({ lastBuild: { ok: true, error: null } })
    await expect(reportFrontendBuild(builder(), '00000000-0000-4000-8000-0000000000a1', { ok: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'build.report').map(entry => entry.summary))
      .toEqual(expect.arrayContaining(['Build of Built failed: astro build exited with 1', 'Build of Built succeeded']))

    // SHADE's own site: after its builder's `succeeded` report (the website module's report route calls this).
    received.length = 0
    // Only a build token reports builds: not an editor, not an admin's session.
    await expect(purgeSiteCaches(editor())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(purgeSiteCaches(admin())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await purgeSiteCaches(builder())
    await runAll()
    expect(bodies()).toEqual([{ hosts: ['localhost:4321'] }])
  })

  it('purges a deleted media file’s address on the media’s targets only (erasure)', async () => {
    await cloudflareTarget('media', 'Media CDN')
    await cloudflareTarget('site', 'Site CDN')
    await mediaFilesDeleted(ctx(), ['media/2026/11/a.jpg', 'media/2026/11/a-320.webp'])
    await runAll()
    expect(bodies()).toEqual([{ files: ['https://media.example.org/media/2026/11/a.jpg', 'https://media.example.org/media/2026/11/a-320.webp'] }])
  })

  it('does not report "everything" as purged when no host can be worked out (a relative media address)', async () => {
    await cloudflareTarget('media', 'Media CDN')
    await clearCachesNow(admin())
    const relative = registerServicePortsFor(Object.create(system()), { files: { url: (key: string) => `/${key}` } as unknown as FilesDriver }) as ServiceContext
    for (let attempt = 1; attempt <= PURGE_RETRIES + 1; attempt++) await runQueuedJobs(relative, attempt)
    expect(received).toEqual([])
    expect((await listPurgeTargets(admin()))[0]).toMatchObject({ waiting: true, lastPurge: { ok: false, error: 'host' } })
  })

  it('keeps a failure on the target in SHADE’s words and retries; after the last try it goes to the error log, never thrown at what asked', async () => {
    const { target } = await cloudflareTarget('api', 'Zone CDN')
    answer = { status: 403, body: { success: false, errors: [{ message: 'Authentication error: secret details' }] } }
    await expect(purgeAfterBurst(system())).resolves.toBeUndefined()
    for (let attempt = 1; attempt <= PURGE_RETRIES + 1; attempt++) await runQueuedJobs(system(), attempt)
    expect(received).toHaveLength(PURGE_RETRIES + 1)
    const [listed] = await listPurgeTargets(admin())
    expect(listed).toMatchObject({ id: target.id, waiting: true, lastPurge: { ok: false, error: 'token', status: 403 } })
    const [group] = await test.owner.select().from(tables.errorLog)
    expect(group).toMatchObject({ scope: 'purge: Zone CDN' })
    expect(JSON.stringify(group)).not.toContain('secret details')
    expect(JSON.stringify(group)).not.toContain(TOKEN)

    // An answer that says it did not work, an address inside the network, a redirect: each in SHADE's word.
    answer = { status: 200, body: { success: false } }
    expect(await testPurgeTarget(admin(), target.id)).toMatchObject({ ok: false, error: 'rejected' })
    const inside = await createPurgeTarget(admin(), { name: 'Inside', fronts: 'api', driver: 'webhook', url: 'https://inside.example/purge' })
    expect(await testPurgeTarget(admin(), inside.target.id)).toMatchObject({ ok: false, error: 'internal' })
    answer = { status: 302 }
    expect(await testPurgeTarget(admin(), target.id)).toMatchObject({ ok: false, error: 'redirect', status: 302 })
  })

  it('sends a test purge of a tag nothing carries, keeps its outcome, and clears what waits only with a real purge', async () => {
    const { target } = await cloudflareTarget('site')
    await expect(testPurgeTarget(editor(), target.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await testPurgeTarget(admin(), target.id)).toMatchObject({ ok: true, error: null, status: 200 })
    expect(bodies()).toEqual([{ tags: ['shade-purge-test'] }])
    expect((await listPurgeTargets(admin()))[0]).toMatchObject({ lastPurge: { ok: true } })
    await expect(testPurgeTarget(admin(), '00000000-0000-4000-8000-0000000000a1')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('clears every cache now for those who may rebuild, at once, audited; with none set it says so and does nothing', async () => {
    // No caches set: nothing queued, nothing claimed in the audit log, and the answer says none.
    const before = (await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'rebuild.trigger').length
    expect(await clearCachesNow(editor())).toEqual({ targets: 0 })
    expect((await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'rebuild.trigger')).toHaveLength(before)
    expect(await test.owner.select().from(tables.queueOutbox)).toEqual([])

    await cloudflareTarget('site')
    await expect(clearCachesNow(ctx({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'AI' }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await clearCachesNow(editor())).toEqual({ targets: 1 })
    await runQueuedJobs(system())
    expect(bodies()).toEqual([{ hosts: ['localhost:4321'] }])
    expect((await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'rebuild.trigger').map(entry => entry.summary)).toContain('Cleared the caches now (1 target)')
  })

  it('edits a target on the generated form (RS5i, gap G10): the editable fields change, the sealed token and the purge state stay', async () => {
    const created = await cloudflareTarget('site', 'Cloudflare')
    const target = created.target
    // The descriptor the generated form builds from: the editable fields only, never the sealed token.
    const descriptor = await descriptorEntityRecord(admin(), 'delivery', 'purge-targets')
    expect(descriptor.fields.map(field => field.name).sort()).toEqual(['cdnId', 'driver', 'fronts', 'name', 'url'])
    expect(descriptor.permissions.update).toBe('settings.update')
    // A patch changes what was sent and leaves the rest — the token stays sealed, the purge state stays.
    const patched = await patchEntityRecord(admin(), 'delivery', 'purge-targets', target.id, { data: { name: 'Renamed', driver: 'fastly' } })
    expect(patched.data).toMatchObject({ name: 'Renamed', driver: 'fastly', fronts: 'site', cdnId: ZONE.toLowerCase() })
    expect(patched.data.tokenSealed).toBeUndefined()
    const stored = await row(target.id)
    expect(stored.name).toBe('Renamed')
    expect(stored.driver).toBe('fastly')
    expect(stored.tokenSealed).not.toBeNull()
    expect(stored.pendingSeq).toBe(0)
    // The list serves the row too, without the token; an editor may not patch.
    const service = entityServiceOf('delivery', 'purge-targets')
    expect((await service!.list(admin(), {})).items[0]).toMatchObject({ data: { name: 'Renamed' } })
    await expect(patchEntityRecord(editor(), 'delivery', 'purge-targets', target.id, { data: { name: 'No' } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
