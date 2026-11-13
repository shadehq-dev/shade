import '../../../../features/users/server/kept-data.ts'
import { tmpdir } from 'node:os'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pluginActor, serviceActor } from '../../../../kernel/actor.ts'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { setCapabilityCheck } from '../../../../kernel/plugins/capabilities/index.ts'
import { ServiceHostError } from '../../../../kernel/ports.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { erasePersonalData, exportOwnPersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { queueOutbox } from '../../../../features/queue/server/queue.sql.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { createTeamMember, resolveApiToken } from '../../../../features/team/server/team.ts'
import { apiTokens } from '../../../../features/team/server/index.ts'
import { issueServiceToken } from '../../../../features/team/server/service-tokens.ts'
import { deleteUser } from '../../../../features/users/server/users.ts'
import { users } from '../../../../features/users/server/users.sql.ts'
import { callService } from '../../../../features/services/server/calls.ts'
import { serviceHostState, serviceLogs, serviceMetrics, startService, stopService } from '../../../../features/services/server/host.ts'
import { serviceAccountErasures } from '../../../../features/services/server/kept-data.ts'
import { memoryServiceHost, type MemoryServiceHost } from '../../../../features/services/server/memory-host.ts'
import { registerService, revokeService } from '../../../../features/services/server/services.ts'
import { services } from '../../../../features/services/server/services.sql.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * The client's services on the host (decision 0002 point 14; shade-services plan step H5): an approved service is registered
 * with the host, started and stopped from the Services screen and taken off when revoked; plugins and core call it
 * through the host only, a plugin only what its services capability names; and what it keeps about people takes part in
 * the privacy tools (decision 0018). Every start gives the service a new token through the host, and the screen reads
 * its logs and metrics there (step H6). The host is the memory one; approval itself is services.test.ts's.
 */

const DIGEST = 'a'.repeat(64)
const PASSWORD = 'a long enough password'

const declaration = (changes: Record<string, unknown> = {}) => ({
  name: 'model',
  description: 'A Python model that tags images',
  image: `ghcr.io/acme/model@sha256:${DIGEST}`,
  limits: { cpus: 1, memoryMb: 512, diskMb: 1024 },
  ports: [8080],
  capabilities: { uses: ['content.read'] },
  ...changes
})

describe.skipIf(!TEST_DATABASE_URL)('the client\'s services on the host (decision 0002 point 14)', () => {
  let test: TestDatabase
  let memory: MemoryServiceHost
  let withHost: boolean
  let ann: TeamMember

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    ...memoryCoordination(manualClock(Date.now())),
    ...(withHost ? { serviceHost: memory.serviceHost } : {})
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const asAnn = () => context({ id: ann.id, role: 'admin', name: 'Ann' })

  /** A service approved as an admin would (services.test.ts checks how): registered, then marked approved. */
  async function approved(changes: Record<string, unknown> = {}) {
    const service = await registerService(asAnn(), { declaration: declaration(changes) })
    await test.db.update(services).set({ status: 'approved', approvedBy: ann.id, approvedAt: new Date() }).where(eq(services.name, service.name))
    return service
  }

  beforeEach(async () => {
    test = await createTestDatabase()
    memory = memoryServiceHost()
    withHost = true
    ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
  })
  afterEach(async () => {
    await test.drop()
  })

  it('without a host: approved, never run or called, and the screen says so', async () => {
    withHost = false
    await approved()
    expect(await serviceHostState(asAnn())).toEqual({ configured: false })
    await expect(startService(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.noHost' })
    await expect(callService(system(), 'model', { path: '/' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.noHost' })
    // Revoking needs no host.
    expect(await revokeService(asAnn(), 'model')).toMatchObject({ status: 'revoked' })
  })

  it('starts and stops an approved service on the host, registering it there first if it must, audited; admins only', async () => {
    await approved()
    expect(await serviceHostState(asAnn())).toEqual({ configured: true, reachable: true, services: {} })
    // Not on the host yet (approved while it was down): starting registers it, as trusted.
    expect(await startService(asAnn(), 'model')).toMatchObject({ name: 'model', status: 'running', isolation: 'container' })
    expect(memory.services.get('model')).toMatchObject({ trusted: true, declaration: { name: 'model', ports: [8080] } })
    expect(await serviceHostState(asAnn())).toMatchObject({ reachable: true, services: { model: { status: 'running' } } })
    await expect(startService(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.hostRefused', params: { name: 'model', message: 'model is already running' } })
    expect(await stopService(asAnn(), 'model')).toMatchObject({ status: 'stopped' })
    expect((await listAudit(system(), { targetId: 'model' })).items.map(item => item.action)).toEqual(['services.stop', 'services.start', 'services.register'])

    // A host that cannot be reached is a state on the screen, and UNAVAILABLE for a change.
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-services:8090 did not answer'))
    expect(await serviceHostState(asAnn())).toEqual({ configured: true, reachable: false, error: 'shade-services:8090 did not answer' })
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-services:8090 did not answer'))
    await expect(startService(asAnn(), 'model')).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'services.errors.hostUnreachable' })

    // Only approved services, only for admins.
    await registerService(asAnn(), { declaration: declaration({ name: 'pending-one' }) })
    await expect(startService(asAnn(), 'pending-one')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.notApproved' })
    await expect(startService(asAnn(), 'nothing')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    for (const ctx of [context({ id: ann.id, role: 'editor', name: 'Ed' }), context(pluginActor('shop')), context(serviceActor('model', ['services.manage']))]) {
      await expect(startService(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(stopService(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(serviceHostState(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('gives the service a new token at every start, through the host; the old one goes once the host has it (step H6)', async () => {
    await approved()
    const serviceTokens = () => test.db.select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.kind, 'service'))
    await startService(asAnn(), 'model')
    const first = memory.tokens.get('model')!
    expect(first).toMatch(/^shd_/)
    expect(await resolveApiToken(system(), first, 'read')).toEqual(serviceActor('model', ['content.read']))
    const [row] = await test.db.select().from(services)
    expect(row!.tokenId).toBe((await serviceTokens())[0]!.id)
    // Audited with the token's prefix, never the token.
    const [audit] = (await listAudit(system(), { action: 'services.start' })).items
    expect(audit!.meta).toMatchObject({ tokenPrefix: first.slice(0, 10) })
    expect(JSON.stringify(audit)).not.toContain(first)

    // Started again: a new token, and the old one stops working.
    await stopService(asAnn(), 'model')
    await startService(asAnn(), 'model')
    const second = memory.tokens.get('model')!
    expect(second).not.toBe(first)
    expect(await resolveApiToken(system(), first, 'read')).toBeNull()
    expect(await resolveApiToken(system(), second, 'read')).toEqual(serviceActor('model', ['content.read']))

    // A start the host refuses (it runs already) or that cannot reach it: the new token goes, the service's stays.
    await expect(startService(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.hostRefused' })
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-services:8090 did not answer'))
    await expect(startService(asAnn(), 'model')).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect(await resolveApiToken(system(), second, 'read')).not.toBeNull()
    expect(await serviceTokens()).toHaveLength(1)

    // A start that died after the host took its token, before the swap: that token is the service's too.
    const stray = await issueServiceToken(test.db, { ownerId: ann.id, service: 'model', actions: ['content.read'] })
    // Revoked: every token of the service goes with it, the stray one too (review F3).
    await revokeService(asAnn(), 'model')
    expect(await resolveApiToken(system(), second, 'read')).toBeNull()
    expect(await resolveApiToken(system(), stray.raw, 'read')).toBeNull()
    expect(await serviceTokens()).toHaveLength(0)
  })

  it('takes a stray token of an earlier start that died back with the next start (review F3)', async () => {
    await approved()
    await startService(asAnn(), 'model')
    const stray = await issueServiceToken(test.db, { ownerId: ann.id, service: 'model', actions: ['content.read'] })
    await stopService(asAnn(), 'model')
    await startService(asAnn(), 'model')
    expect(await resolveApiToken(system(), stray.raw, 'read')).toBeNull()
    expect(await test.db.select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.kind, 'service'))).toHaveLength(1)
  })

  it('refuses a start whose token would not work, and keeps no token when the service is revoked while it starts (step H6)', async () => {
    await approved()
    // The admin who approved it is gone: a token of theirs would not work.
    await test.db.update(services).set({ approvedBy: null })
    await expect(startService(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.tokenStopped', params: { name: 'model' } })
    expect(memory.services.has('model')).toBe(false)

    // Revoked while the host starts it: the new token is deleted and the host is asked to stop it.
    await test.db.update(services).set({ approvedBy: ann.id })
    const start = memory.serviceHost.start
    memory.serviceHost.start = async (name, token) => {
      const started = await start(name, token)
      await test.db.update(services).set({ status: 'revoked' }).where(eq(services.name, name))
      return started
    }
    await expect(startService(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.notApproved' })
    expect(await resolveApiToken(system(), memory.tokens.get('model')!, 'read')).toBeNull()
    expect(memory.services.get('model')).toMatchObject({ status: 'stopped' })
  })

  it('keeps the token of an approval given while it started, never one of the approval revoked meanwhile (concurrency pass)', async () => {
    await approved()
    // While the host starts it, Ann revokes it, registers a narrower declaration and approves that one, with its token.
    let approval: Awaited<ReturnType<typeof issueServiceToken>> | undefined
    let first = ''
    const start = memory.serviceHost.start
    memory.serviceHost.start = async (name, token) => {
      const started = await start(name, token)
      if (!approval) {
        first = token
        await revokeService(asAnn(), name)
        await registerService(asAnn(), { declaration: declaration({ capabilities: { uses: [] } }) })
        approval = await issueServiceToken(test.db, { ownerId: ann.id, service: name, actions: [] })
        await test.db.update(services).set({ status: 'approved', approvedBy: ann.id, approvedAt: new Date(), tokenId: approval.id }).where(eq(services.name, name))
      }
      return started
    }
    await expect(startService(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.notApproved' })
    // The token of the first approval (with content.read) is gone; the second approval's stays the service's.
    expect(await resolveApiToken(system(), first, 'read')).toBeNull()
    expect(memory.services.get('model')?.status).not.toBe('running')
    expect(await resolveApiToken(system(), approval!.raw, 'read')).toEqual(serviceActor('model', []))
    expect((await test.db.select().from(services))[0]).toMatchObject({ status: 'approved', tokenId: approval!.id })
    expect((await listAudit(system(), { action: 'services.start' })).items).toEqual([])
  })

  it('reads a service\'s logs and metrics on the host, for admins (step H6)', async () => {
    await approved()
    await startService(asAnn(), 'model')
    const sample = (at: string) => ({ at, cpuPercent: 2.5, memoryBytes: 64 * 1024 * 1024, memoryLimitBytes: 512 * 1024 * 1024, pids: 4, netRxBytes: 1000, netTxBytes: 2000, blockReadBytes: 0, blockWriteBytes: 0 })
    const lines = ['2026-11-04T10:00:00Z host started', '2026-11-04T10:00:01Z stdout listening on 8080', '2026-11-04T10:00:02Z host egress allowed api.example.com:443']
    memory.logs.set('model', lines)
    memory.samples.set('model', [sample('2026-11-04T09:00:00.000Z'), sample('2026-11-04T10:00:00.000Z')])
    expect(await serviceLogs(asAnn(), 'model')).toEqual({ lines })
    expect(await serviceLogs(asAnn(), 'model', { lines: '2' })).toEqual({ lines: lines.slice(1) })
    expect(await serviceMetrics(asAnn(), 'model', { since: '2026-11-04T09:30:00Z' })).toEqual({ samples: [sample('2026-11-04T10:00:00.000Z')] })
    expect((await serviceMetrics(asAnn(), 'model')).samples).toHaveLength(2)
    await expect(serviceLogs(asAnn(), 'model', { lines: '0' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(serviceLogs(asAnn(), 'model', { lines: '5000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(serviceMetrics(asAnn(), 'model', { since: 'yesterday' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(serviceLogs(asAnn(), 'nothing')).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // A host that is down, or that does not have it.
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-services:8090 did not answer'))
    await expect(serviceLogs(asAnn(), 'model')).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'services.errors.hostUnreachable' })
    memory.failNext(new ServiceHostError('NOT_FOUND', 'No service is registered as model'))
    await expect(serviceMetrics(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.notOnHost' })
    // Admins only.
    for (const ctx of [context({ id: ann.id, role: 'editor', name: 'Ed' }), context(pluginActor('shop')), context(serviceActor('model', ['services.read']))]) {
      await expect(serviceLogs(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(serviceMetrics(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    withHost = false
    await expect(serviceLogs(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.noHost' })
  })

  it('takes a revoked service off the host, and takes it off later when the host could not then', async () => {
    await approved()
    await startService(asAnn(), 'model')
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-services:8090 did not answer'))
    // Revoked all the same: the token is gone; the host still has it, and says so.
    await expect(revokeService(asAnn(), 'model')).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'services.errors.hostUnreachable' })
    expect((await test.db.select().from(services))[0]).toMatchObject({ status: 'revoked', tokenId: null })
    expect(memory.services.has('model')).toBe(true)
    // Revoking again takes it off; once off, there is nothing to revoke.
    expect(await revokeService(asAnn(), 'model')).toMatchObject({ status: 'revoked' })
    expect(memory.services.has('model')).toBe(false)
    await expect(revokeService(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.notApproved' })
    expect((await listAudit(system(), { action: 'services.revoke' })).items).toHaveLength(1)
  })

  it('refuses a declaration that keeps personal data without a port to answer on', async () => {
    await expect(registerService(asAnn(), { declaration: declaration({ ports: [], capabilities: { personalData: { purpose: 'Quotes', kept: 'person' } } }) }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'ports', key: 'services.errors.personalDataPort' }] })
  })

  describe('calls (callService)', () => {
    afterEach(() => {
      setCapabilityCheck(null)
    })

    it('calls an approved, running service through the host and answers a Response', async () => {
      await approved()
      await startService(asAnn(), 'model')
      const answer = await callService(system(), 'model', { method: 'POST', path: '/predict?size=3', headers: { 'Content-Type': 'application/json' }, body: '{"size":3}' })
      expect(answer.status).toBe(200)
      expect(await answer.text()).toBe('POST /predict?size=3')
      expect(memory.calls).toEqual([{ name: 'model', method: 'POST', path: '/predict?size=3', headers: { 'content-type': 'application/json' }, timeoutMs: 10_000, body: new TextEncoder().encode('{"size":3}') }])
      // No body where the status has none.
      memory.answer = () => ({ status: 204, headers: {}, body: new Uint8Array() })
      expect((await callService(system(), 'model', { method: 'DELETE', path: '/cache' })).status).toBe(204)

      // The rules: a path, the short list of headers, at most 1 MB, at most 60 seconds.
      await expect(callService(system(), 'model', { path: 'http://169.254.169.254/' })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(callService(system(), 'model', { path: '/', headers: { authorization: 'Bearer x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(callService(system(), 'model', { method: 'POST', path: '/', body: new Uint8Array(1024 * 1024 + 1) })).rejects.toMatchObject({ code: 'VALIDATION', key: 'services.errors.bodyTooLarge' })
      await expect(callService(system(), 'model', { path: '/', timeoutMs: 120_000 })).rejects.toMatchObject({ code: 'VALIDATION' })

      // The host's answers, in SHADE's words.
      memory.failNext(new ServiceHostError('TIMEOUT', 'model did not answer within 10000 ms'))
      await expect(callService(system(), 'model', { path: '/slow' })).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'services.errors.serviceTimeout', params: { name: 'model' } })
      memory.failNext(new ServiceHostError('BAD_GATEWAY', 'model could not be reached on port 8080'))
      await expect(callService(system(), 'model', { path: '/' })).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'services.errors.serviceFailed' })
      await stopService(asAnn(), 'model')
      await expect(callService(system(), 'model', { path: '/' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.hostRefused' })
    })

    it('calls only approved services', async () => {
      await registerService(asAnn(), { declaration: declaration() })
      await expect(callService(system(), 'model', { path: '/' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.notApproved' })
      await expect(callService(system(), 'nothing', { path: '/' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(memory.calls).toEqual([])
    })

    it('lets a plugin call only the services its services capability names', async () => {
      await approved()
      await approved({ name: 'other' })
      await startService(asAnn(), 'model')
      await startService(asAnn(), 'other')
      const declared: Record<string, { names: string[] } | undefined> = { shop: { names: ['model'] } }
      setCapabilityCheck(async (ctx, capability) => {
        const plugin = (ctx as ServiceContext & { plugin?: string }).plugin!
        const params = capability === 'services' ? declared[plugin] : undefined
        if (!params) throw Object.assign(new Error(`The ${plugin} plugin does not have the ${capability} capability (not declared)`), { code: 'FORBIDDEN' })
        return params
      })
      const shop = asPlugin(system(), 'shop')
      expect(await (await callService(shop, 'model', { path: '/ping' })).text()).toBe('GET /ping')
      await expect(callService(shop, 'other', { path: '/ping' })).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The shop plugin does not have the services capability for other' })
      await expect(callService(asPlugin(system(), 'blog'), 'model', { path: '/ping' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(memory.calls.map(call => call.name)).toEqual(['model'])
    })
  })

  describe('personal data (decision 0018)', () => {
    it('finds and erases what a service keeps by address, with the rest of the person\'s data', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'person' } } })
      await startService(asAnn(), 'model')
      memory.kept.set('model', new Map([['ann@example.org', [{ quote: 12 }, { quote: 14 }]], ['bob@example.org', [{ quote: 1 }]]]))
      const found = await findPersonalData(asAnn(), { email: 'Ann@Example.org' })
      expect(found.kinds.find(kind => kind.key === 'services')).toEqual({ key: 'services', label: 'privacy.kinds.services', erasable: true, records: [{ service: 'model', records: [{ quote: 12 }, { quote: 14 }] }] })
      expect(memory.personal).toEqual([{ name: 'model', operation: 'find', subject: { email: 'ann@example.org' } }])
      const erased = await erasePersonalData(asAnn(), { email: 'ann@example.org' })
      expect(erased.deleted).toMatchObject({ services: 2 })
      expect(memory.kept.get('model')!.has('ann@example.org')).toBe(false)
      expect(memory.kept.get('model')!.has('bob@example.org')).toBe(true)
    })

    it('asks a service that keeps data by account with the ids of the person\'s accounts, read before the account goes', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'user' } } })
      await startService(asAnn(), 'model')
      const [user] = await test.db.insert(users).values({ email: 'ann@example.org', name: 'Ann', emailVerified: true }).returning()
      memory.kept.set('model', new Map([[user!.id, [{ quote: 12 }]]]))
      const own = await exportOwnPersonalData(Object.create(system(), { actor: { value: null } }) as ServiceContext, { email: 'ann@example.org', emailVerified: true })
      expect(own.kinds.find(kind => kind.key === 'services')!.records).toEqual([{ service: 'model', records: [{ quote: 12 }] }])
      // Erasing deletes the account too: the service is still asked by its id.
      const erased = await erasePersonalData(asAnn(), { email: 'ann@example.org' })
      expect(erased.deleted).toMatchObject({ 'services': 1, 'user-account': 1 })
      expect(memory.personal.filter(request => request.operation === 'erase')).toEqual([{ name: 'model', operation: 'erase', subject: { userIds: [user!.id] } }])
      // Someone without an account: the service is not asked.
      memory.personal.length = 0
      await findPersonalData(asAnn(), { email: 'nobody@example.org' })
      expect(memory.personal).toEqual([])
    })

    it('erases the services first, outside a transaction: one that fails stops the erase before SHADE deletes anything', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'user' } } })
      await startService(asAnn(), 'model')
      const [user] = await test.db.insert(users).values({ email: 'ann@example.org', name: 'Ann', emailVerified: true }).returning()
      memory.kept.set('model', new Map([[user!.id, [{ quote: 12 }]]]))
      // When the service is asked to erase, nothing of SHADE's went yet.
      const accountsWhenAsked: number[] = []
      const personalData = memory.serviceHost.personalData
      memory.serviceHost.personalData = (async (name: string, operation: 'find' | 'erase', subject: { email: string }) => {
        if (operation === 'erase') {
          accountsWhenAsked.push((await test.db.select({ id: users.id }).from(users)).length)
        }
        return (personalData as (n: string, o: 'find' | 'erase', s: { email: string }) => Promise<unknown>)(name, operation, subject)
      }) as typeof memory.serviceHost.personalData

      // The service fails: the erase stops, and the account and its data stay.
      memory.failNext(new ServiceHostError('BAD_GATEWAY', 'model answered 500'))
      await expect(erasePersonalData(asAnn(), { email: 'ann@example.org' })).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'services.errors.serviceFailed' })
      expect(await test.db.select({ id: users.id }).from(users)).toHaveLength(1)
      expect(memory.kept.get('model')!.has(user!.id)).toBe(true)
      // The audit log says the erase stopped there, with nothing deleted (review F2).
      expect((await listAudit(system(), { action: 'privacy.erase' })).items).toMatchObject([{ meta: { failed: 'services', deleted: {} } }])

      // Asked again: the service first, then SHADE's own.
      const erased = await erasePersonalData(asAnn(), { email: 'ann@example.org' })
      expect(erased.deleted).toMatchObject({ 'services': 1, 'user-account': 1 })
      expect(accountsWhenAsked).toEqual([1, 1])
      expect(await test.db.select({ id: users.id }).from(users)).toHaveLength(0)
    })

    it('fails the lookup rather than leaving a service\'s data out unseen', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'person' } } })
      // On the host but not running.
      await startService(asAnn(), 'model')
      await stopService(asAnn(), 'model')
      await expect(findPersonalData(asAnn(), { email: 'ann@example.org' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.hostRefused' })
      withHost = false
      await expect(findPersonalData(asAnn(), { email: 'ann@example.org' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.personalDataNoHost', params: { name: 'model' } })
    })

    it('erases what a service keeps for a deleted account through a job, once the host can be reached', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'user' } } })
      await startService(asAnn(), 'model')
      const [user] = await test.db.insert(users).values({ email: 'ann@example.org', name: 'Ann' }).returning()
      memory.kept.set('model', new Map([[user!.id, [{ quote: 12 }]]]))
      await deleteUser(asAnn(), user!.id)
      const jobs = await test.db.select().from(queueOutbox).where(eq(queueOutbox.queue, 'services.erase-accounts'))
      expect(jobs.map(job => job.payload)).toEqual([{ userIds: [user!.id] }])
      // The worker runs it: the host is down the first time (tried again), then it erases.
      memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-services:8090 did not answer'))
      const run = () => serviceAccountErasures.handle(system(), { userIds: [user!.id] }, { attempt: 1, last: false, signal: new AbortController().signal })
      await expect(run()).rejects.toMatchObject({ code: 'UNAVAILABLE' })
      await run()
      expect(memory.kept.get('model')!.has(user!.id)).toBe(false)
    })
  })
})
