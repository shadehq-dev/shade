import { tmpdir } from 'node:os'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { moduleActor, programActor, systemActor } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { can, mayHold } from '../../../../kernel/permissions.ts'
import { registerCollectionActions } from '../../../../modules/content/entries/shared/permissions.ts'
import { roleGrants, setCustomRoles, isAssignable } from '../../../../modules/team/team/shared/roles.ts'
import { privateAction, privateCollection } from '../../../testing/fixtures/private-collection.ts'
import { isMcpForbidden } from '../../../../modules/ai/ai/server/mcp/tools.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../modules/audit/audit/server/audit.ts'
import { checkAlerts, listAlerts } from '../../../../modules/errors/errors/server/alerts.ts'
import { createLocalFiles } from '../../../../modules/media/media/server/files/index.ts'
import { media } from '../../../../modules/media/media/server/media.sql.ts'
import { updateMedia } from '../../../../modules/media/media/server/media.ts'
import type { TeamMember } from '../../../../modules/team/team/shared/auth.ts'
import { createTeamAuth, type TeamAuth } from '../../../../modules/team/team/server/auth-loader.ts'
import { createCustomRole } from '../../../../modules/team/team/server/roles.ts'
import { teamMembers } from '../../../../modules/team/team/server/index.ts'
import { apiTokens } from '../../../../modules/team/team/server/team.sql.ts'
import { confirmTwoFactor, createApiToken, createTeamMember, listApiTokens, resolveApiToken, revokeApiToken, signIn, startTwoFactor } from '../../../../modules/team/team/server/team.ts'
import { approveProgram, listPrograms, NEEDS_SECOND_FACTOR_FOR_PROGRAM, registerProgram, revokeProgram, programApprovalFactors, programPasskeyOptions, type ProgramIdentity } from '../../../../modules/programs/programs/server/programs.ts'
import { programs } from '../../../../modules/programs/programs/server/programs.sql.ts'
import { ProgramHostError } from '../../../../kernel/ports.ts'
import { memoryProgramHost } from '../../../../modules/programs/programs/server/memory-host.ts'
import { cookiesOf, totp } from '../../../testing/team-auth.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { asTestContext } from '../../../../test/testing/context.ts'
import { registerServicePortsFor } from '../../../../kernel/service-ports.ts'

/*
 * The client's programs (decision 0006 point 2; programs host plan step H2): an admin registers a declaration, approves it
 * after signing in again with the password and two-factor, and the program gets a token of its own that does exactly
 * what its declaration uses, audited as `program:<name>`; revoking takes the token away. Real team sign-in (Better
 * Auth) and real two-factor codes, as the module approvals' test.
 */

const PASSWORD = 'a long enough password'
const DIGEST = 'a'.repeat(64)

/** A program's declaration, as its `program.json` says it. */
const declaration = (changes: Record<string, unknown> = {}) => ({
  name: 'model',
  description: 'A Python model that tags images',
  image: `ghcr.io/acme/model@sha256:${DIGEST}`,
  limits: { cpus: 1, memoryMb: 512, diskMb: 1024 },
  ports: [8080],
  capabilities: { network: { hosts: ['api.example.com'] }, uses: ['content.read', 'media.read', 'media.update'] },
  ...changes
})

describe('the client\'s programs (decision 0006 point 2)', () => {
  let test: TestDatabase
  let auth: TeamAuth
  let ports: ReturnType<typeof memoryCoordination>
  /** Ann: an admin with two-factor, signed in (`annCookie`), with her authenticator app's link. */
  let ann: TeamMember
  let annCookie: Headers
  let annApp: { totpURI: string }

  const context = (actor: ServiceContext['actor']): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    cache: ports.cache,
    messages: ports.messages,
    counters: ports.counters
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const as = (member: TeamMember) => context({ id: member.id, role: member.role, name: member.name })
  const identity = (cookie: Headers): ProgramIdentity => ({ auth, headers: cookie })
  /** Each code once: a fresh 30-second step each time, as an authenticator app shows them. */
  let step = 0
  const code = () => totp(annApp.totpURI, Date.now() + 30_000 * (step++ % 2))

  const signInAs = async (email: string) => cookiesOf((await signIn(context(null), auth, { email, password: PASSWORD }, new Headers())).headers)

  /** Ann approves `name` as she would on the screen: its name typed, her password and a code. */
  /** Approved without a host, so the token is in the answer (with a host it comes with every start: host.test.ts). */
  const approveAsAnn = async (name = 'model') => {
    const approved = await approveProgram(as(ann), identity(annCookie), name, { confirm: name, password: PASSWORD, code: code() })
    if (!approved.token) throw new Error('No token without a host')
    return { ...approved, token: approved.token }
  }

  beforeEach(async () => {
    test = await createTestDatabase()
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
    ports = memoryCoordination(manualClock(Date.now()))
    ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
    const cookie = await signInAs('ann@example.com')
    const setup = await startTwoFactor(as(ann), auth, { password: PASSWORD }, cookie)
    const confirmed = await confirmTwoFactor(as(ann), auth, { code: totp(setup.totpURI) }, cookie)
    annCookie = confirmed.headers.getSetCookie().length ? cookiesOf(confirmed.headers) : cookie
    annApp = setup
  })
  afterEach(async () => {
    setCustomRoles([])
    await test.drop()
  })

  it('stays with admins: never a custom role\'s, a module\'s, a program\'s, MCP\'s or the system\'s', async () => {
    for (const action of ['programs.read', 'programs.manage'] as const) {
      expect(isAssignable(action)).toBe(false)
      expect(!mayHold('program', action)).toBe(true)
      expect(isMcpForbidden(action)).toBe(true)
    }
    // No custom role may hold them; a declaration's `uses` gives a program's actor nothing of them either.
    await expect(createCustomRole(as(ann), { key: 'ops', name: 'Ops', grants: roleGrants({ actions: ['programs.read'] }) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await createCustomRole(as(ann), { key: 'ops', name: 'Ops', grants: roleGrants({ actions: ['media.read'] }) })
    const refused = [
      context({ id: ann.id, role: 'editor', name: 'Ed' }),
      context({ id: ann.id, role: 'editor', name: 'Ops', customRole: 'ops' }),
      context({ id: ann.id, role: 'ai', name: 'Robot' }),
      context(moduleActor('shop')),
      context(systemActor('test')),
      context(programActor('model', ['programs.read', 'programs.manage']))
    ]
    for (const ctx of refused) {
      await expect(listPrograms(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(registerProgram(ctx, { declaration: declaration() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(approveProgram(ctx, identity(annCookie), 'model', { confirm: 'model', password: PASSWORD, code: '123456' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(revokeProgram(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(programApprovalFactors(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(programPasskeyOptions(ctx, identity(annCookie))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    await expect(listPrograms(context(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(await test.owner.select().from(programs)).toEqual([])
  })

  it('checks a declaration: its shape, its ports and the actions it uses, each problem by itself', async () => {
    const problems = async (input: unknown) => {
      const error = await registerProgram(as(ann), { declaration: input }).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ code: 'VALIDATION' })
      return (error as { issues: { path: string, key?: string }[] }).issues
    }
    expect((await problems(declaration({ image: 'ghcr.io/acme/model:latest' }))).map(issue => issue.path)).toEqual(['image'])
    expect((await problems({ ...declaration(), extra: true })).length).toBe(1)
    expect(await problems(declaration({ ports: [8080, 8080] }))).toMatchObject([{ path: 'ports', key: 'programs.errors.portTwice' }])
    // What stays with admins, and what SHADE doesn't know. A collection of personal data is never a program's (its class).
    registerCollectionActions([privateCollection])
    expect(await problems(declaration({ capabilities: { uses: ['content.read', 'team.manage', 'programs.manage', 'settings.update', privateAction('read'), 'nobody.knows'] } }))).toMatchObject([
      { path: 'capabilities.uses.1', key: 'programs.errors.useForbidden' },
      { path: 'capabilities.uses.2', key: 'programs.errors.useForbidden' },
      { path: 'capabilities.uses.3', key: 'programs.errors.useForbidden' },
      { path: 'capabilities.uses.4', key: 'programs.errors.useForbidden' },
      { path: 'capabilities.uses.5', key: 'programs.errors.useUnknown' }
    ])
    expect(await test.owner.select().from(programs)).toEqual([])
  })

  it('registers a declaration as pending: nothing runs, no token, audited programs.register', async () => {
    const program = await registerProgram(as(ann), { declaration: declaration() })
    expect(program).toMatchObject({ name: 'model', status: 'pending', imageDigest: `sha256:${DIGEST}`, approvedBy: null, tokenPrefix: null })
    // Normalised: the defaults filled in.
    expect(program.declaration.limits.pids).toBe(256)
    expect(await listPrograms(as(ann))).toEqual([program])
    expect(await test.owner.select().from(apiTokens)).toEqual([])
    const [audit] = (await listAudit(system(), { action: 'programs.register' })).items
    expect(audit).toMatchObject({ targetId: 'model', actorName: 'Ann', meta: { uses: ['content.read', 'media.read', 'media.update'], hosts: ['api.example.com'] } })
    // A new declaration replaces a pending one.
    expect(await registerProgram(as(ann), { declaration: declaration({ description: 'Tags images, faster' }) })).toMatchObject({ description: 'Tags images, faster', status: 'pending' })
  })

  it('approves only with the name typed and after signing in again: the password with a second factor, never alone', async () => {
    await registerProgram(as(ann), { declaration: declaration() })
    const attempt = (input: Record<string, unknown>) => approveProgram(as(ann), identity(annCookie), 'model', { confirm: 'model', password: PASSWORD, ...input } as never)
    await expect(attempt({ confirm: 'other', code: code() })).rejects.toMatchObject({ code: 'VALIDATION', key: 'programs.errors.typeName' })
    // The password alone, or with both a code and a passkey: refused by the input.
    await expect(attempt({})).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(attempt({ code: code(), passkey: { id: 'x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A wrong password with the right code, the right password with a wrong code.
    await expect(attempt({ password: 'not the password', code: code() })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('not right') })
    await expect(attempt({ code: '000000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await listAudit(system(), { action: 'programs.approve-failed' })).items).toHaveLength(2)
    await expect(approveProgram(as(ann), identity(annCookie), 'nothing', { confirm: 'nothing', password: PASSWORD, code: code() })).rejects.toMatchObject({ code: 'NOT_FOUND', key: 'programs.errors.notFound' })
    expect((await listPrograms(as(ann)))[0]!.status).toBe('pending')

    // An admin without two-factor or a passkey is told to set one up, and nothing is checked.
    const bob = await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    const bobCookie = await signInAs('bob@example.com')
    expect(await programApprovalFactors(as(bob))).toEqual({ twoFactor: false, passkey: false })
    await expect(approveProgram(as(bob), identity(bobCookie), 'model', { confirm: 'model', password: PASSWORD, code: '123456' })).rejects.toMatchObject({ code: 'FORBIDDEN', message: NEEDS_SECOND_FACTOR_FOR_PROGRAM })

    // Five attempts per quarter hour.
    for (let i = 0; i < 3; i++) await expect(attempt({ code: '000000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(attempt({ code: code() })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('gives an approved program a token, shown once, that does exactly what it declared, as program:<name>', async () => {
    await registerProgram(as(ann), { declaration: declaration() })
    const { program, token } = await approveAsAnn()
    expect(program).toMatchObject({ status: 'approved', approvedBy: 'Ann', tokenPrefix: token.slice(0, 10), tokenStopped: false })
    expect(token).toMatch(/^shd_/)
    const [audit] = (await listAudit(system(), { action: 'programs.approve' })).items
    expect(audit).toMatchObject({ targetId: 'model', actorName: 'Ann', meta: { imageDigest: `sha256:${DIGEST}`, uses: ['content.read', 'media.read', 'media.update'], tokenPrefix: token.slice(0, 10), by: 'two-factor' } })
    // Approving raises the programs alert.
    expect(await checkAlerts(system())).toContain('programs')
    expect((await listAlerts(system())).find(alert => alert.rule === 'programs')!.items[0]).toContain('model')

    // The token: on the content and data APIs, never MCP; the program's actor with its uses.
    for (const kind of ['content', 'data'] as const) {
      expect(await resolveApiToken(system(), token, kind)).toEqual(programActor('model', ['content.read', 'media.read', 'media.update']))
    }
    expect(await resolveApiToken(system(), token, 'mcp')).toBeNull()
    const actor = (await resolveApiToken(system(), token, 'data'))!
    expect(can(actor, 'content.read')).toBe(true)
    expect(can(actor, 'media.update')).toBe(true)
    expect(can(actor, 'media.upload')).toBe(false)
    expect(can(actor, 'programs.read')).toBe(false)
    expect(can(actor, privateAction('read'))).toBe(false)

    // What it does is audited as the program, with no team member behind it.
    const [image] = await test.owner.insert(media).values({ filename: 'a.png', storageKey: 'a.png', mime: 'image/png', size: 1, width: 1, height: 1 }).returning()
    await updateMedia(context(actor), image!.id, { alt: 'A tagged image' })
    const [changed] = (await listAudit(system(), { targetId: image!.id })).items
    expect(changed).toMatchObject({ actorName: 'program:model', actorId: null })
    // What it didn't declare is refused.
    await expect(listPrograms(context(actor))).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Listed with the tokens, revoked only with its program; no one makes one on the Tokens screen.
    expect((await listApiTokens(as(ann))).find(row => row.kind === 'program')).toMatchObject({ name: 'model', teamMemberId: ann.id })
    const [row] = await test.owner.select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.kind, 'program'))
    await expect(revokeApiToken(as(ann), row!.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createApiToken(as(ann), { name: 'Sneaky', kind: 'program' as never })).rejects.toMatchObject({ code: 'VALIDATION' })

    // Approved: approving again, or a new declaration, waits for a revocation.
    await expect(approveAsAnn()).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.notPending' })
    await expect(registerProgram(as(ann), { declaration: declaration() })).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.approvedAlready' })
  })

  it('revokes a program with its token: its next call is refused, and it may wait for approval again', async () => {
    await registerProgram(as(ann), { declaration: declaration() })
    const { token } = await approveAsAnn()
    const revoked = await revokeProgram(as(ann), 'model')
    expect(revoked).toMatchObject({ status: 'revoked', tokenPrefix: null })
    expect(await resolveApiToken(system(), token, 'data')).toBeNull()
    expect(await test.owner.select().from(apiTokens)).toEqual([])
    const [audit] = (await listAudit(system(), { action: 'programs.revoke' })).items
    expect(audit).toMatchObject({ targetId: 'model', actorName: 'Ann' })
    await expect(revokeProgram(as(ann), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'programs.errors.notApproved' })
    await expect(revokeProgram(as(ann), 'nothing')).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // A new declaration waits again; approving it makes a new token.
    expect(await registerProgram(as(ann), { declaration: declaration({ capabilities: { uses: ['content.read'] } }) })).toMatchObject({ status: 'pending', approvedBy: null })
    const again = await approveAsAnn()
    expect(again.token).not.toBe(token)
    expect(await resolveApiToken(system(), again.token, 'content')).toEqual(programActor('model', ['content.read']))
  })

  it('hands an approved declaration to the host; a host that is down does not undo the approval (step H5)', async () => {
    const memory = memoryProgramHost()
    const withHost = () => registerServicePortsFor(Object.create(as(ann)), { programHost: memory.programHost })
    await registerProgram(as(ann), { declaration: declaration() })
    const { hostError, token } = await approveProgram(withHost(), identity(annCookie), 'model', { confirm: 'model', password: PASSWORD, code: code() })
    expect(hostError).toBeUndefined()
    // No token to copy: every start gives the program a new one through the host (step H6).
    expect(token).toBeUndefined()
    expect(memory.programs.get('model')).toMatchObject({ status: 'stopped', declaration: { name: 'model', image: `ghcr.io/acme/model@sha256:${DIGEST}` } })
    // Revoked: taken off the host.
    await revokeProgram(withHost(), 'model')
    expect(memory.programs.has('model')).toBe(false)

    await registerProgram(as(ann), { declaration: declaration() })
    memory.failNext(new ProgramHostError('UNREACHABLE', 'shade-programs:8090 did not answer'))
    const again = await approveProgram(withHost(), identity(annCookie), 'model', { confirm: 'model', password: PASSWORD, code: code() })
    expect(again).toMatchObject({ program: { status: 'approved' }, hostError: 'shade-programs:8090 did not answer' })
    expect(memory.programs.has('model')).toBe(false)
  })

  it('ends the token when the admin who approved it is deactivated, as every token of theirs', async () => {
    await registerProgram(as(ann), { declaration: declaration() })
    const { token } = await approveAsAnn()
    await test.owner.update(teamMembers).set({ active: false }).where(eq(teamMembers.id, ann.id))
    expect(await resolveApiToken(system(), token, 'data')).toBeNull()
    // The screen says so: approved, with a token that stopped.
    expect((await listPrograms(system())).find(program => program.name === 'model')).toMatchObject({ status: 'approved', tokenStopped: true })
  })
})
