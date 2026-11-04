import '../../users/server/kept-data'
import { tmpdir } from 'node:os'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pluginActor, serviceActor } from '../../../kernel/actor'
import { asPlugin, type ServiceContext } from '../../../kernel/context'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing'
import { noopHooks } from '../../../kernel/hooks'
import { setCapabilityCheck } from '../../../kernel/plugins/capabilities'
import { ServiceHostError } from '../../../kernel/ports'
import { listAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createLocalFiles } from '../../media/server/files'
import { erasePersonalData, exportOwnPersonalData, findPersonalData } from '../../privacy/server/privacy'
import { queueOutbox } from '../../queue/server/queue.sql'
import type { TeamMember } from '../../team/shared/auth'
import { createTeamMember } from '../../team/server/team'
import { deleteUser } from '../../users/server/users'
import { users } from '../../users/server/users.sql'
import { callService } from './calls'
import { serviceHostState, startService, stopService } from './host'
import { serviceAccountErasures } from './kept-data'
import { memoryServiceHost, type MemoryServiceHost } from './memory-host'
import { registerService, revokeService } from './services'
import { services } from './services.sql'

/*
 * The client's services on the host (decision 0024; shade-host plan step H5): an approved service is registered with
 * the host, started and stopped from the Services screen and taken off when revoked; plugins and core call it through
 * the host only, a plugin only what its services capability names; and what it keeps about people takes part in the
 * privacy tools (decision 0018). The host is the memory one; approval itself is services.test.ts's.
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

describe.skipIf(!TEST_DATABASE_URL)('the client\'s services on the host (decision 0024)', () => {
  let test: TestDatabase
  let memory: MemoryServiceHost
  let withHost: boolean
  let ann: TeamMember

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    actor,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    ...memoryCoordination(manualClock(Date.now())),
    ...(withHost ? { host: memory.host } : {})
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
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-host:8090 did not answer'))
    expect(await serviceHostState(asAnn())).toEqual({ configured: true, reachable: false, error: 'shade-host:8090 did not answer' })
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-host:8090 did not answer'))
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

  it('takes a revoked service off the host, and takes it off later when the host could not then', async () => {
    await approved()
    await startService(asAnn(), 'model')
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-host:8090 did not answer'))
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
      memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-host:8090 did not answer'))
      const run = () => serviceAccountErasures.handle(system(), { userIds: [user!.id] }, { attempt: 1, last: false, signal: new AbortController().signal })
      await expect(run()).rejects.toMatchObject({ code: 'UNAVAILABLE' })
      await run()
      expect(memory.kept.get('model')!.has(user!.id)).toBe(false)
    })
  })
})
