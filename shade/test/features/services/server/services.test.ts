import { createHmac } from 'node:crypto'
import { tmpdir } from 'node:os'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pluginActor, serviceActor, systemActor } from '../../../../kernel/actor'
import type { ServiceContext } from '../../../../kernel/context'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing'
import { noopHooks } from '../../../../kernel/hooks'
import { can, isForbiddenToPlugins, setCustomRoles } from '../../../../kernel/permissions'
import { isMcpForbidden } from '../../../../features/ai/server/mcp/tools'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit'
import { checkAlerts, listAlerts } from '../../../../features/errors/server/alerts'
import { createLocalFiles } from '../../../../features/media/server/files'
import { media } from '../../../../features/media/server/media.sql'
import { updateMedia } from '../../../../features/media/server/media'
import { isAssignable } from '../../../../features/team/shared/roles'
import type { TeamMember } from '../../../../features/team/shared/auth'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader'
import { createCustomRole } from '../../../../features/team/server/roles'
import { teamMembers } from '../../../../features/team/server'
import { apiTokens } from '../../../../features/team/server/team.sql'
import { confirmTwoFactor, createApiToken, createTeamMember, listApiTokens, resolveApiToken, revokeApiToken, signIn, startTwoFactor } from '../../../../features/team/server/team'
import { approveService, listServices, NEEDS_SECOND_FACTOR_FOR_SERVICE, registerService, revokeService, serviceApprovalFactors, servicePasskeyOptions, type ServiceIdentity } from '../../../../features/services/server/services'
import { services } from '../../../../features/services/server/services.sql'
import { ServiceHostError } from '../../../../kernel/ports'
import { memoryServiceHost } from '../../../../features/services/server/memory-host'

/*
 * The client's services (decision 0024; shade-host plan step H2): an admin registers a declaration, approves it after
 * signing in again with the password and two-factor, and the service gets a token of its own that does exactly what
 * its declaration uses, audited as `service:<name>`; revoking takes the token away. Real team sign-in (Better Auth) and
 * real two-factor codes, as the plugin approvals' test.
 */

const PASSWORD = 'a long enough password'
const DIGEST = 'a'.repeat(64)

/** RFC 6238 code (SHA-1, 6 digits, 30 s) for the base32 secret of an `otpauth://` link, like an authenticator app. */
function totp(uri: string, at = Date.now()): string {
  const secret = new URL(uri).searchParams.get('secret')!.replace(/=+$/, '').toUpperCase()
  let bits = ''
  for (const char of secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map(byte => Number.parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const hmac = createHmac('sha1', key).update(counter).digest()
  const offset = hmac[hmac.length - 1]! & 0xf
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

const cookiesOf = (response: Headers) => new Headers({ cookie: response.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ') })

/** A service's declaration, as its `service.json` says it. */
const declaration = (changes: Record<string, unknown> = {}) => ({
  name: 'model',
  description: 'A Python model that tags images',
  image: `ghcr.io/acme/model@sha256:${DIGEST}`,
  limits: { cpus: 1, memoryMb: 512, diskMb: 1024 },
  ports: [8080],
  capabilities: { network: { hosts: ['api.example.com'] }, uses: ['content.read', 'media.read', 'media.update'] },
  ...changes
})

describe.skipIf(!TEST_DATABASE_URL)('the client\'s services (decision 0024)', () => {
  let test: TestDatabase
  let auth: TeamAuth
  let ports: ReturnType<typeof memoryCoordination>
  /** Ann: an admin with two-factor, signed in (`annCookie`), with her authenticator app's link. */
  let ann: TeamMember
  let annCookie: Headers
  let annApp: { totpURI: string }

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    actor,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    cache: ports.cache,
    messages: ports.messages,
    counters: ports.counters
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const as = (member: TeamMember) => context({ id: member.id, role: member.role, name: member.name })
  const identity = (cookie: Headers): ServiceIdentity => ({ auth, headers: cookie })
  /** Each code once: a fresh 30-second step each time, as an authenticator app shows them. */
  let step = 0
  const code = () => totp(annApp.totpURI, Date.now() + 30_000 * (step++ % 2))

  const signInAs = async (email: string) => cookiesOf((await signIn(context(null), auth, { email, password: PASSWORD }, new Headers())).headers)

  /** Ann approves `name` as she would on the screen: its name typed, her password and a code. */
  /** Approved without a host, so the token is in the answer (with a host it comes with every start: host.test.ts). */
  const approveAsAnn = async (name = 'model') => {
    const approved = await approveService(as(ann), identity(annCookie), name, { confirm: name, password: PASSWORD, code: code() })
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

  it('stays with admins: never a custom role\'s, a plugin\'s, a service\'s, MCP\'s or the system\'s', async () => {
    for (const action of ['services.read', 'services.manage'] as const) {
      expect(isAssignable(action)).toBe(false)
      expect(isForbiddenToPlugins(action)).toBe(true)
      expect(isMcpForbidden(action)).toBe(true)
    }
    // No custom role may hold them; a declaration's `uses` gives a service's actor nothing of them either.
    await expect(createCustomRole(as(ann), { key: 'ops', name: 'Ops', actions: ['services.read'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await createCustomRole(as(ann), { key: 'ops', name: 'Ops', actions: ['media.read'] })
    const refused = [
      context({ id: ann.id, role: 'editor', name: 'Ed' }),
      context({ id: ann.id, role: 'editor', name: 'Ops', customRole: 'ops' }),
      context({ id: ann.id, role: 'ai', name: 'Robot' }),
      context(pluginActor('shop')),
      context(systemActor('test')),
      context(serviceActor('model', ['services.read', 'services.manage']))
    ]
    for (const ctx of refused) {
      await expect(listServices(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(registerService(ctx, { declaration: declaration() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(approveService(ctx, identity(annCookie), 'model', { confirm: 'model', password: PASSWORD, code: '123456' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(revokeService(ctx, 'model')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(serviceApprovalFactors(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(servicePasskeyOptions(ctx, identity(annCookie))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    await expect(listServices(context(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(await test.db.select().from(services)).toEqual([])
  })

  it('checks a declaration: its shape, its ports and the actions it uses, each problem by itself', async () => {
    const problems = async (input: unknown) => {
      const error = await registerService(as(ann), { declaration: input }).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ code: 'VALIDATION' })
      return (error as { issues: { path: string, key?: string }[] }).issues
    }
    expect((await problems(declaration({ image: 'ghcr.io/acme/model:latest' }))).map(issue => issue.path)).toEqual(['image'])
    expect((await problems({ ...declaration(), extra: true })).length).toBe(1)
    expect(await problems(declaration({ ports: [8080, 8080] }))).toMatchObject([{ path: 'ports', key: 'services.errors.portTwice' }])
    // What stays with admins, and what SHADE doesn't know.
    expect(await problems(declaration({ capabilities: { uses: ['content.read', 'team.manage', 'services.manage', 'settings.update', 'collections.forms.read', 'nobody.knows'] } }))).toMatchObject([
      { path: 'capabilities.uses.1', key: 'services.errors.useForbidden' },
      { path: 'capabilities.uses.2', key: 'services.errors.useForbidden' },
      { path: 'capabilities.uses.3', key: 'services.errors.useForbidden' },
      { path: 'capabilities.uses.4', key: 'services.errors.useForbidden' },
      { path: 'capabilities.uses.5', key: 'services.errors.useUnknown' }
    ])
    expect(await test.db.select().from(services)).toEqual([])
  })

  it('registers a declaration as pending: nothing runs, no token, audited services.register', async () => {
    const service = await registerService(as(ann), { declaration: declaration() })
    expect(service).toMatchObject({ name: 'model', status: 'pending', imageDigest: `sha256:${DIGEST}`, approvedBy: null, tokenPrefix: null })
    // Normalised: the defaults filled in.
    expect(service.declaration.limits.pids).toBe(256)
    expect(await listServices(as(ann))).toEqual([service])
    expect(await test.db.select().from(apiTokens)).toEqual([])
    const [audit] = (await listAudit(system(), { action: 'services.register' })).items
    expect(audit).toMatchObject({ targetId: 'model', actorName: 'Ann', meta: { uses: ['content.read', 'media.read', 'media.update'], hosts: ['api.example.com'] } })
    // A new declaration replaces a pending one.
    expect(await registerService(as(ann), { declaration: declaration({ description: 'Tags images, faster' }) })).toMatchObject({ description: 'Tags images, faster', status: 'pending' })
  })

  it('approves only with the name typed and after signing in again: the password with a second factor, never alone', async () => {
    await registerService(as(ann), { declaration: declaration() })
    const attempt = (input: Record<string, unknown>) => approveService(as(ann), identity(annCookie), 'model', { confirm: 'model', password: PASSWORD, ...input } as never)
    await expect(attempt({ confirm: 'other', code: code() })).rejects.toMatchObject({ code: 'VALIDATION', key: 'services.errors.typeName' })
    // The password alone, or with both a code and a passkey: refused by the input.
    await expect(attempt({})).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(attempt({ code: code(), passkey: { id: 'x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A wrong password with the right code, the right password with a wrong code.
    await expect(attempt({ password: 'not the password', code: code() })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('not right') })
    await expect(attempt({ code: '000000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await listAudit(system(), { action: 'services.approve-failed' })).items).toHaveLength(2)
    await expect(approveService(as(ann), identity(annCookie), 'nothing', { confirm: 'nothing', password: PASSWORD, code: code() })).rejects.toMatchObject({ code: 'NOT_FOUND', key: 'services.errors.notFound' })
    expect((await listServices(as(ann)))[0]!.status).toBe('pending')

    // An admin without two-factor or a passkey is told to set one up, and nothing is checked.
    const bob = await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    const bobCookie = await signInAs('bob@example.com')
    expect(await serviceApprovalFactors(as(bob))).toEqual({ twoFactor: false, passkey: false })
    await expect(approveService(as(bob), identity(bobCookie), 'model', { confirm: 'model', password: PASSWORD, code: '123456' })).rejects.toMatchObject({ code: 'FORBIDDEN', message: NEEDS_SECOND_FACTOR_FOR_SERVICE })

    // Five attempts per quarter hour.
    for (let i = 0; i < 3; i++) await expect(attempt({ code: '000000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(attempt({ code: code() })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('gives an approved service a token, shown once, that does exactly what it declared, as service:<name>', async () => {
    await registerService(as(ann), { declaration: declaration() })
    const { service, token } = await approveAsAnn()
    expect(service).toMatchObject({ status: 'approved', approvedBy: 'Ann', tokenPrefix: token.slice(0, 10), tokenStopped: false })
    expect(token).toMatch(/^shd_/)
    const [audit] = (await listAudit(system(), { action: 'services.approve' })).items
    expect(audit).toMatchObject({ targetId: 'model', actorName: 'Ann', meta: { imageDigest: `sha256:${DIGEST}`, uses: ['content.read', 'media.read', 'media.update'], tokenPrefix: token.slice(0, 10), by: 'two-factor' } })
    // Approving raises the services alert.
    expect(await checkAlerts(system())).toContain('services')
    expect((await listAlerts(system())).find(alert => alert.rule === 'services')!.items[0]).toContain('model')

    // The token: on the content and data APIs, never MCP; the service's actor with its uses.
    for (const kind of ['read', 'data'] as const) {
      expect(await resolveApiToken(system(), token, kind)).toEqual(serviceActor('model', ['content.read', 'media.read', 'media.update']))
    }
    expect(await resolveApiToken(system(), token, 'mcp')).toBeNull()
    const actor = (await resolveApiToken(system(), token, 'data'))!
    expect(can(actor, 'content.read')).toBe(true)
    expect(can(actor, 'media.update')).toBe(true)
    expect(can(actor, 'media.upload')).toBe(false)
    expect(can(actor, 'services.read')).toBe(false)
    expect(can(actor, 'collections.forms.read')).toBe(false)

    // What it does is audited as the service, with no team member behind it.
    const [image] = await test.db.insert(media).values({ filename: 'a.png', storageKey: 'a.png', mime: 'image/png', size: 1, width: 1, height: 1 }).returning()
    await updateMedia(context(actor), image!.id, { alt: 'A tagged image' })
    const [changed] = (await listAudit(system(), { targetId: image!.id })).items
    expect(changed).toMatchObject({ actorName: 'service:model', actorId: null })
    // What it didn't declare is refused.
    await expect(listServices(context(actor))).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Listed with the tokens, revoked only with its service; no one makes one on the Tokens screen.
    expect((await listApiTokens(as(ann))).find(row => row.kind === 'service')).toMatchObject({ name: 'model', userId: ann.id })
    const [row] = await test.db.select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.kind, 'service'))
    await expect(revokeApiToken(as(ann), row!.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createApiToken(as(ann), { name: 'Sneaky', kind: 'service' as never })).rejects.toMatchObject({ code: 'VALIDATION' })

    // Approved: approving again, or a new declaration, waits for a revocation.
    await expect(approveAsAnn()).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.notPending' })
    await expect(registerService(as(ann), { declaration: declaration() })).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.approvedAlready' })
  })

  it('revokes a service with its token: its next call is refused, and it may wait for approval again', async () => {
    await registerService(as(ann), { declaration: declaration() })
    const { token } = await approveAsAnn()
    const revoked = await revokeService(as(ann), 'model')
    expect(revoked).toMatchObject({ status: 'revoked', tokenPrefix: null })
    expect(await resolveApiToken(system(), token, 'data')).toBeNull()
    expect(await test.db.select().from(apiTokens)).toEqual([])
    const [audit] = (await listAudit(system(), { action: 'services.revoke' })).items
    expect(audit).toMatchObject({ targetId: 'model', actorName: 'Ann' })
    await expect(revokeService(as(ann), 'model')).rejects.toMatchObject({ code: 'CONFLICT', key: 'services.errors.notApproved' })
    await expect(revokeService(as(ann), 'nothing')).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // A new declaration waits again; approving it makes a new token.
    expect(await registerService(as(ann), { declaration: declaration({ capabilities: { uses: ['content.read'] } }) })).toMatchObject({ status: 'pending', approvedBy: null })
    const again = await approveAsAnn()
    expect(again.token).not.toBe(token)
    expect(await resolveApiToken(system(), again.token, 'read')).toEqual(serviceActor('model', ['content.read']))
  })

  it('hands an approved declaration to the host, as trusted; a host that is down does not undo the approval (step H5)', async () => {
    const memory = memoryServiceHost()
    const withHost = () => ({ ...as(ann), host: memory.host })
    await registerService(as(ann), { declaration: declaration() })
    const { hostError, token } = await approveService(withHost(), identity(annCookie), 'model', { confirm: 'model', password: PASSWORD, code: code() })
    expect(hostError).toBeUndefined()
    // No token to copy: every start gives the service a new one through the host (step H6).
    expect(token).toBeUndefined()
    expect(memory.services.get('model')).toMatchObject({ status: 'stopped', trusted: true, declaration: { name: 'model', image: `ghcr.io/acme/model@sha256:${DIGEST}` } })
    // Revoked: taken off the host.
    await revokeService(withHost(), 'model')
    expect(memory.services.has('model')).toBe(false)

    await registerService(as(ann), { declaration: declaration() })
    memory.failNext(new ServiceHostError('UNREACHABLE', 'shade-host:8090 did not answer'))
    const again = await approveService(withHost(), identity(annCookie), 'model', { confirm: 'model', password: PASSWORD, code: code() })
    expect(again).toMatchObject({ service: { status: 'approved' }, hostError: 'shade-host:8090 did not answer' })
    expect(memory.services.has('model')).toBe(false)
  })

  it('ends the token when the admin who approved it is deactivated, as every token of theirs', async () => {
    await registerService(as(ann), { declaration: declaration() })
    const { token } = await approveAsAnn()
    await test.db.update(teamMembers).set({ active: false }).where(eq(teamMembers.id, ann.id))
    expect(await resolveApiToken(system(), token, 'data')).toBeNull()
    // The screen says so: approved, with a token that stopped.
    expect((await listServices(system())).find(service => service.name === 'model')).toMatchObject({ status: 'approved', tokenStopped: true })
  })
})
