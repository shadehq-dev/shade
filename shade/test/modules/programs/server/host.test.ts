import '../../../../modules/accounts/accounts/server/kept-data.ts'
import { tmpdir } from 'node:os'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { moduleActor, programActor } from '../../../../kernel/actor.ts'
import { asModule, type ServiceContext } from '../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { setCapabilityCheck } from '../../../../kernel/modules/capabilities/index.ts'
import { ProgramHostError } from '../../../../kernel/ports.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../modules/audit/audit/server/audit.ts'
import { createLocalFiles } from '../../../../modules/media/media/server/files/index.ts'
import { erasePersonalData, exportOwnPersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { queueOutbox } from '../../../../kernel/queue/queue.sql.ts'
import type { TeamMember } from '../../../../modules/team/team/shared/auth.ts'
import { createTeamMember, resolveApiToken } from '../../../../modules/team/team/server/team.ts'
import { apiTokens } from '../../../../modules/team/team/server/index.ts'
import { issueProgramToken } from '../../../../modules/team/team/server/program-tokens.ts'
import { deleteAccount } from '../../../../modules/accounts/accounts/server/accounts.ts'
import { accounts } from '../../../../modules/accounts/accounts/server/accounts.sql.ts'
import { callProgram } from '../../../../modules/programs/programs/server/calls.ts'
import { programHostState, programLogs, programMetrics, startProgram, stopProgram } from '../../../../modules/programs/programs/server/host.ts'
import { programAccountErasures } from '../../../../modules/programs/programs/server/kept-data.ts'
import { memoryProgramHost, type MemoryProgramHost } from '../../../../modules/programs/programs/server/memory-host.ts'
import { registerProgram, revokeProgram } from '../../../../modules/programs/programs/server/programs.ts'
import { programs } from '../../../../modules/programs/programs/server/programs.sql.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { insertAccounts } from '../../../testing/accounts.ts'
import { asTestContext } from '../../../../test/testing/context.ts'

/*
 * The client's programs on the host (decision 0006 point 2; programs host plan step H5): an approved program is registered
 * with the host, started and stopped from the Programs screen and taken off when revoked; modules and core call it
 * through the host only, a module only what its programs capability names; and what it keeps about people takes part in
 * the privacy tools (decision 0017). Every start gives the program a new token through the host, and the screen reads
 * its logs and metrics there (step H6). The host is the memory one; approval itself is programs.test.ts's.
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

describe('the client\'s programs on the host (decision 0006 point 2)', () => {
  let test: TestDatabase
  let memory: MemoryProgramHost
  let withHost: boolean
  let ann: TeamMember

  const context = (actor: ServiceContext['actor']): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    ...memoryCoordination(manualClock(Date.now())),
    ...(withHost ? { programHost: memory.programHost } : {})
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const asAnn = () => context({ id: ann.id, role: 'admin', name: 'Ann' })

  /** A program approved as an admin would (programs.test.ts checks how): registered, then marked approved. */
  async function approved(changes: Record<string, unknown> = {}) {
    const program = await registerProgram(asAnn(), { declaration: declaration(changes) })
    await test.owner.update(programs).set({ status: 'approved', approvedBy: ann.id, approvedAt: new Date() }).where(eq(programs.name, program.name))
    return program
  }

  beforeEach(async () => {
    test = await createTestDatabase()
    memory = memoryProgramHost()
    withHost = true
    ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
  })
  afterEach(async () => {
    await test.drop()
  })

  it('without a host: approved, never run or called, and the screen says so', async () => {
    withHost = false
    await approved()
    expect(await programHostState(asAnn())).toEqual({ configured: false })
    await expect(startProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.noHost' })
    await expect(callProgram(system(), 'model', { path: '/' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.noHost' })
    // Revoking needs no host.
    expect(await revokeProgram(asAnn(), 'model')).toMatchObject({ status: 'revoked' })
  })

  it('starts and stops an approved program on the host, registering it there first if it must, audited; admins only', async () => {
    await approved()
    expect(await programHostState(asAnn())).toEqual({ configured: true, reachable: true, programs: {} })
    // Not on the host yet (approved while it was down): starting registers it first.
    expect(await startProgram(asAnn(), 'model')).toMatchObject({ name: 'model', status: 'running' })
    expect(memory.programs.get('model')).toMatchObject({ declaration: { name: 'model', ports: [8080] } })
    expect(await programHostState(asAnn())).toMatchObject({ reachable: true, programs: { model: { status: 'running' } } })
    await expect(startProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.hostRefused', params: { name: 'model', message: 'model is already running' } })
    expect(await stopProgram(asAnn(), 'model')).toMatchObject({ status: 'stopped' })
    expect((await listAudit(system(), { targetId: 'model' })).items.map(item => item.action)).toEqual(['programs.stop', 'programs.start', 'programs.register'])

    // A host that cannot be reached is a state on the screen, and UNAVAILABLE for a change.
    memory.failNext(new ProgramHostError('UNREACHABLE', 'shade-programs:8090 did not answer'))
    expect(await programHostState(asAnn())).toEqual({ configured: true, reachable: false, error: 'shade-programs:8090 did not answer' })
    memory.failNext(new ProgramHostError('UNREACHABLE', 'shade-programs:8090 did not answer'))
    await expect(startProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'programs.errors.hostUnreachable' })

    // Only approved programs, only for admins.
    await registerProgram(asAnn(), { declaration: declaration({ name: 'pending-one' }) })
    await expect(startProgram(asAnn(), 'pending-one')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.notApproved' })
    await expect(startProgram(asAnn(), 'nothing')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    for (const ctx of [context({ id: ann.id, role: 'editor', name: 'Ed' }), context(moduleActor('shop')), context(programActor('model', ['programs.manage']))]) {
      await expect(startProgram(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(stopProgram(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(programHostState(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('gives the program a new token at every start, through the host; the old one goes once the host has it (step H6)', async () => {
    await approved()
    const programTokens = () => test.owner.select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.kind, 'program'))
    await startProgram(asAnn(), 'model')
    const first = memory.tokens.get('model')!
    expect(first).toMatch(/^shd_/)
    expect(await resolveApiToken(system(), first, 'content')).toEqual(programActor('model', ['content.read']))
    const [row] = await test.owner.select().from(programs)
    expect(row!.tokenId).toBe((await programTokens())[0]!.id)
    // Audited with the token's prefix, never the token.
    const [audit] = (await listAudit(system(), { action: 'programs.start' })).items
    expect(audit!.meta).toMatchObject({ tokenPrefix: first.slice(0, 10) })
    expect(JSON.stringify(audit)).not.toContain(first)

    // Started again: a new token, and the old one stops working.
    await stopProgram(asAnn(), 'model')
    await startProgram(asAnn(), 'model')
    const second = memory.tokens.get('model')!
    expect(second).not.toBe(first)
    expect(await resolveApiToken(system(), first, 'content')).toBeNull()
    expect(await resolveApiToken(system(), second, 'content')).toEqual(programActor('model', ['content.read']))

    // A start the host refuses (it runs already) or that cannot reach it: the new token goes, the program's stays.
    await expect(startProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.hostRefused' })
    memory.failNext(new ProgramHostError('UNREACHABLE', 'shade-programs:8090 did not answer'))
    await expect(startProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect(await resolveApiToken(system(), second, 'content')).not.toBeNull()
    expect(await programTokens()).toHaveLength(1)

    // A start that died after the host took its token, before the swap: that token is the program's too.
    const stray = await issueProgramToken(test, { ownerId: ann.id, program: 'model', actions: ['content.read'] })
    // Revoked: every token of the program goes with it, the stray one too (review F3).
    await revokeProgram(asAnn(), 'model')
    expect(await resolveApiToken(system(), second, 'content')).toBeNull()
    expect(await resolveApiToken(system(), stray.raw, 'content')).toBeNull()
    expect(await programTokens()).toHaveLength(0)
  })

  it('takes a stray token of an earlier start that died back with the next start (review F3)', async () => {
    await approved()
    await startProgram(asAnn(), 'model')
    const stray = await issueProgramToken(test, { ownerId: ann.id, program: 'model', actions: ['content.read'] })
    await stopProgram(asAnn(), 'model')
    await startProgram(asAnn(), 'model')
    expect(await resolveApiToken(system(), stray.raw, 'content')).toBeNull()
    expect(await test.owner.select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.kind, 'program'))).toHaveLength(1)
  })

  it('refuses a start whose token would not work, and keeps no token when the program is revoked while it starts (step H6)', async () => {
    await approved()
    // The admin who approved it is gone: a token of theirs would not work.
    await test.owner.update(programs).set({ approvedBy: null })
    await expect(startProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.tokenStopped', params: { name: 'model' } })
    expect(memory.programs.has('model')).toBe(false)

    // Revoked while the host starts it: the new token is deleted and the host is asked to stop it.
    await test.owner.update(programs).set({ approvedBy: ann.id })
    const start = memory.programHost.start
    memory.programHost.start = async (name, token) => {
      const started = await start(name, token)
      await test.owner.update(programs).set({ status: 'revoked' }).where(eq(programs.name, name))
      return started
    }
    await expect(startProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.notApproved' })
    expect(await resolveApiToken(system(), memory.tokens.get('model')!, 'content')).toBeNull()
    expect(memory.programs.get('model')).toMatchObject({ status: 'stopped' })
  })

  it('keeps the token of an approval given while it started, never one of the approval revoked meanwhile (concurrency pass)', async () => {
    await approved()
    // While the host starts it, Ann revokes it, registers a narrower declaration and approves that one, with its token.
    let approval: Awaited<ReturnType<typeof issueProgramToken>> | undefined
    let first = ''
    const start = memory.programHost.start
    memory.programHost.start = async (name, token) => {
      const started = await start(name, token)
      if (!approval) {
        first = token
        await revokeProgram(asAnn(), name)
        await registerProgram(asAnn(), { declaration: declaration({ capabilities: { uses: [] } }) })
        approval = await issueProgramToken(test, { ownerId: ann.id, program: name, actions: [] })
        await test.owner.update(programs).set({ status: 'approved', approvedBy: ann.id, approvedAt: new Date(), tokenId: approval.id }).where(eq(programs.name, name))
      }
      return started
    }
    await expect(startProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.notApproved' })
    // The token of the first approval (with content.read) is gone; the second approval's stays the program's.
    expect(await resolveApiToken(system(), first, 'content')).toBeNull()
    expect(memory.programs.get('model')?.status).not.toBe('running')
    expect(await resolveApiToken(system(), approval!.raw, 'content')).toEqual(programActor('model', []))
    expect((await test.owner.select().from(programs))[0]).toMatchObject({ status: 'approved', tokenId: approval!.id })
    expect((await listAudit(system(), { action: 'programs.start' })).items).toEqual([])
  })

  it('reads a program\'s logs and metrics on the host, for admins (step H6)', async () => {
    await approved()
    await startProgram(asAnn(), 'model')
    const sample = (at: string) => ({ at, cpuPercent: 2.5, memoryBytes: 64 * 1024 * 1024, memoryLimitBytes: 512 * 1024 * 1024, pids: 4, netRxBytes: 1000, netTxBytes: 2000, blockReadBytes: 0, blockWriteBytes: 0 })
    const lines = ['2026-11-04T10:00:00Z host started', '2026-11-04T10:00:01Z stdout listening on 8080', '2026-11-04T10:00:02Z host egress allowed api.example.com:443']
    memory.logs.set('model', lines)
    memory.samples.set('model', [sample('2026-11-04T09:00:00.000Z'), sample('2026-11-04T10:00:00.000Z')])
    expect(await programLogs(asAnn(), 'model')).toEqual({ lines })
    expect(await programLogs(asAnn(), 'model', { lines: '2' })).toEqual({ lines: lines.slice(1) })
    expect(await programMetrics(asAnn(), 'model', { since: '2026-11-04T09:30:00Z' })).toEqual({ samples: [sample('2026-11-04T10:00:00.000Z')] })
    expect((await programMetrics(asAnn(), 'model')).samples).toHaveLength(2)
    await expect(programLogs(asAnn(), 'model', { lines: '0' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(programLogs(asAnn(), 'model', { lines: '5000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(programMetrics(asAnn(), 'model', { since: 'yesterday' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(programLogs(asAnn(), 'nothing')).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // A host that is down, or that does not have it.
    memory.failNext(new ProgramHostError('UNREACHABLE', 'shade-programs:8090 did not answer'))
    await expect(programLogs(asAnn(), 'model')).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'programs.errors.hostUnreachable' })
    memory.failNext(new ProgramHostError('NOT_FOUND', 'No program is registered as model'))
    await expect(programMetrics(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.notOnHost' })
    // Admins only.
    for (const ctx of [context({ id: ann.id, role: 'editor', name: 'Ed' }), context(moduleActor('shop')), context(programActor('model', ['programs.read']))]) {
      await expect(programLogs(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(programMetrics(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    withHost = false
    await expect(programLogs(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.noHost' })
  })

  it('takes a revoked program off the host, and takes it off later when the host could not then', async () => {
    await approved()
    await startProgram(asAnn(), 'model')
    memory.failNext(new ProgramHostError('UNREACHABLE', 'shade-programs:8090 did not answer'))
    // Revoked all the same: the token is gone; the host still has it, and says so.
    await expect(revokeProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'programs.errors.hostUnreachable' })
    expect((await test.owner.select().from(programs))[0]).toMatchObject({ status: 'revoked', tokenId: null })
    expect(memory.programs.has('model')).toBe(true)
    // Revoking again takes it off; once off, there is nothing to revoke.
    expect(await revokeProgram(asAnn(), 'model')).toMatchObject({ status: 'revoked' })
    expect(memory.programs.has('model')).toBe(false)
    await expect(revokeProgram(asAnn(), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.notApproved' })
    expect((await listAudit(system(), { action: 'programs.revoke' })).items).toHaveLength(1)
  })

  it('refuses a declaration that keeps personal data without a port to answer on', async () => {
    await expect(registerProgram(asAnn(), { declaration: declaration({ ports: [], capabilities: { personalData: { purpose: 'Quotes', kept: 'person' } } }) }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'ports', key: 'programs.errors.personalDataPort' }] })
  })

  describe('calls (callProgram)', () => {
    afterEach(() => {
      setCapabilityCheck(null)
    })

    it('calls an approved, running program through the host and answers a Response', async () => {
      await approved()
      await startProgram(asAnn(), 'model')
      const answer = await callProgram(system(), 'model', { method: 'POST', path: '/predict?size=3', headers: { 'Content-Type': 'application/json' }, body: '{"size":3}' })
      expect(answer.status).toBe(200)
      expect(await answer.text()).toBe('POST /predict?size=3')
      expect(memory.calls).toEqual([{ name: 'model', method: 'POST', path: '/predict?size=3', headers: { 'content-type': 'application/json' }, timeoutMs: 10_000, body: new TextEncoder().encode('{"size":3}') }])
      // No body where the status has none.
      memory.answer = () => ({ status: 204, headers: {}, body: new Uint8Array() })
      expect((await callProgram(system(), 'model', { method: 'DELETE', path: '/cache' })).status).toBe(204)

      // The rules: a path, the short list of headers, at most 1 MB, at most 60 seconds.
      await expect(callProgram(system(), 'model', { path: 'http://169.254.169.254/' })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(callProgram(system(), 'model', { path: '/', headers: { authorization: 'Bearer x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(callProgram(system(), 'model', { method: 'POST', path: '/', body: new Uint8Array(1024 * 1024 + 1) })).rejects.toMatchObject({ code: 'VALIDATION', key: 'programs.errors.bodyTooLarge' })
      await expect(callProgram(system(), 'model', { path: '/', timeoutMs: 120_000 })).rejects.toMatchObject({ code: 'VALIDATION' })

      // The host's answers, in SHADE's words.
      memory.failNext(new ProgramHostError('TIMEOUT', 'model did not answer within 10000 ms'))
      await expect(callProgram(system(), 'model', { path: '/slow' })).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'programs.errors.programTimeout', params: { name: 'model' } })
      memory.failNext(new ProgramHostError('BAD_GATEWAY', 'model could not be reached on port 8080'))
      await expect(callProgram(system(), 'model', { path: '/' })).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'programs.errors.programFailed' })
      await stopProgram(asAnn(), 'model')
      await expect(callProgram(system(), 'model', { path: '/' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.hostRefused' })
    })

    it('calls only approved programs', async () => {
      await registerProgram(asAnn(), { declaration: declaration() })
      await expect(callProgram(system(), 'model', { path: '/' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.notApproved' })
      await expect(callProgram(system(), 'nothing', { path: '/' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(memory.calls).toEqual([])
    })

    it('lets a module call only the programs its programs capability names', async () => {
      await approved()
      await approved({ name: 'other' })
      await startProgram(asAnn(), 'model')
      await startProgram(asAnn(), 'other')
      const declared: Record<string, { names: string[] } | undefined> = { shop: { names: ['model'] } }
      setCapabilityCheck(async (ctx, capability) => {
        const plugin = (ctx as ServiceContext & { plugin?: string }).plugin!
        const params = capability === 'programs' ? declared[plugin] : undefined
        if (!params) throw Object.assign(new Error(`The ${plugin} module does not have the ${capability} capability (not declared)`), { code: 'FORBIDDEN' })
        return params
      })
      const shop = asModule(system(), 'shop')
      expect(await (await callProgram(shop, 'model', { path: '/ping' })).text()).toBe('GET /ping')
      await expect(callProgram(shop, 'other', { path: '/ping' })).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The shop module does not have the programs capability for other' })
      await expect(callProgram(asModule(system(), 'blog'), 'model', { path: '/ping' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(memory.calls.map(call => call.name)).toEqual(['model'])
    })
  })

  describe('personal data (decision 0017)', () => {
    it('finds and erases what a program keeps by address, with the rest of the person\'s data', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'person' } } })
      await startProgram(asAnn(), 'model')
      memory.kept.set('model', new Map([['ann@example.org', [{ quote: 12 }, { quote: 14 }]], ['bob@example.org', [{ quote: 1 }]]]))
      const found = await findPersonalData(asAnn(), { email: 'Ann@Example.org' })
      expect(found.kinds.find(kind => kind.key === 'programs')).toEqual({ key: 'programs', label: 'privacy.kinds.programs', erasable: true, records: [{ program: 'model', records: [{ quote: 12 }, { quote: 14 }] }] })
      expect(memory.personal).toEqual([{ name: 'model', operation: 'find', subject: { email: 'ann@example.org' } }])
      const erased = await erasePersonalData(asAnn(), { email: 'ann@example.org' })
      expect(erased.deleted).toMatchObject({ programs: 2 })
      expect(memory.kept.get('model')!.has('ann@example.org')).toBe(false)
      expect(memory.kept.get('model')!.has('bob@example.org')).toBe(true)
    })

    it('asks a program that keeps data by account with the ids of the person\'s accounts, read before the account goes', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'account' } } })
      await startProgram(asAnn(), 'model')
      const [user] = await insertAccounts(test.db, [{ email: 'ann@example.org', name: 'Ann' }])
      memory.kept.set('model', new Map([[user!.id, [{ quote: 12 }]]]))
      const own = await exportOwnPersonalData(Object.create(system(), { actor: { value: null } }) as ServiceContext, { email: 'ann@example.org' })
      expect(own.kinds.find(kind => kind.key === 'programs')!.records).toEqual([{ program: 'model', records: [{ quote: 12 }] }])
      // Erasing deletes the account too: the program is still asked by its id.
      const erased = await erasePersonalData(asAnn(), { email: 'ann@example.org' })
      expect(erased.deleted).toMatchObject({ 'programs': 1, 'account-account': 1 })
      expect(memory.personal.filter(request => request.operation === 'erase')).toEqual([{ name: 'model', operation: 'erase', subject: { accountIds: [user!.id] } }])
      // Someone without an account: the program is not asked.
      memory.personal.length = 0
      await findPersonalData(asAnn(), { email: 'nobody@example.org' })
      expect(memory.personal).toEqual([])
    })

    it('erases the programs first, outside a transaction: one that fails stops the erase before SHADE deletes anything', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'account' } } })
      await startProgram(asAnn(), 'model')
      const [user] = await insertAccounts(test.db, [{ email: 'ann@example.org', name: 'Ann' }])
      memory.kept.set('model', new Map([[user!.id, [{ quote: 12 }]]]))
      // When the program is asked to erase, nothing of SHADE's went yet.
      const accountsWhenAsked: number[] = []
      const personalData = memory.programHost.personalData
      memory.programHost.personalData = (async (name: string, operation: 'find' | 'erase', subject: { email: string }) => {
        if (operation === 'erase') {
          accountsWhenAsked.push((await test.owner.select({ id: accounts.id }).from(accounts)).length)
        }
        return (personalData as (n: string, o: 'find' | 'erase', s: { email: string }) => Promise<unknown>)(name, operation, subject)
      }) as typeof memory.programHost.personalData

      // The program fails: the erase stops, and the account and its data stay.
      memory.failNext(new ProgramHostError('BAD_GATEWAY', 'model answered 500'))
      await expect(erasePersonalData(asAnn(), { email: 'ann@example.org' })).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'programs.errors.programFailed' })
      expect(await test.owner.select({ id: accounts.id }).from(accounts)).toHaveLength(1)
      expect(memory.kept.get('model')!.has(user!.id)).toBe(true)
      // The audit log says the erase stopped there, with nothing deleted (review F2).
      expect((await listAudit(system(), { action: 'privacy.erase' })).items).toMatchObject([{ meta: { failed: 'programs', deleted: {} } }])

      // Asked again: the program first, then SHADE's own.
      const erased = await erasePersonalData(asAnn(), { email: 'ann@example.org' })
      expect(erased.deleted).toMatchObject({ 'programs': 1, 'account-account': 1 })
      expect(accountsWhenAsked).toEqual([1, 1])
      expect(await test.owner.select({ id: accounts.id }).from(accounts)).toHaveLength(0)
    })

    it('fails the lookup rather than leaving a program\'s data out unseen', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'person' } } })
      // On the host but not running.
      await startProgram(asAnn(), 'model')
      await stopProgram(asAnn(), 'model')
      await expect(findPersonalData(asAnn(), { email: 'ann@example.org' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.hostRefused' })
      withHost = false
      await expect(findPersonalData(asAnn(), { email: 'ann@example.org' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.personalDataNoHost', params: { name: 'model' } })
    })

    it('erases what a program keeps for a deleted account through a job, once the host can be reached', async () => {
      await approved({ capabilities: { personalData: { purpose: 'Saved quotes', kept: 'account' } } })
      await startProgram(asAnn(), 'model')
      const [user] = await test.owner.insert(accounts).values({ email: 'ann@example.org', name: 'Ann' }).returning()
      memory.kept.set('model', new Map([[user!.id, [{ quote: 12 }]]]))
      await deleteAccount(asAnn(), user!.id)
      const jobs = await test.owner.select().from(queueOutbox).where(eq(queueOutbox.queue, 'programs.erase-accounts'))
      expect(jobs.map(job => job.payload)).toEqual([{ accountIds: [user!.id] }])
      // The worker runs it: the host is down the first time (tried again), then it erases.
      memory.failNext(new ProgramHostError('UNREACHABLE', 'shade-programs:8090 did not answer'))
      const run = () => programAccountErasures.handle(system(), { accountIds: [user!.id] }, { attempt: 1, last: false, signal: new AbortController().signal })
      await expect(run()).rejects.toMatchObject({ code: 'UNAVAILABLE' })
      await run()
      expect(memory.kept.get('model')!.has(user!.id)).toBe(false)
    })

    it('plans the erasure again a day later when its tries ran out: an erasure is owed, not given up on', async () => {
      await test.owner.delete(queueOutbox)
      const before = Date.now()
      await programAccountErasures.giveUp(system(), { accountIds: ['a1'] }, new Error('host down'))
      const [job] = await test.owner.select().from(queueOutbox).where(eq(queueOutbox.queue, 'programs.erase-accounts'))
      expect(job!.payload).toEqual({ accountIds: ['a1'] })
      expect(job!.runAt.getTime() - before).toBeGreaterThanOrEqual(23 * 3_600_000)
    })
  })
})
