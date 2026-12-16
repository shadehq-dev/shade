import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { TeamRole, TeamMember } from '../../../../../modules/team/team/shared/auth.ts'
import type { ErrorCode } from '../../../../../kernel/common.ts'
import { and, eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bindPrincipal, openStep, principalOf, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTeamAuth, SESSION_TTL_SECONDS, type TeamAuth } from '../../../../../modules/team/team/server/auth-loader.ts'
import { verifyPassword } from '../../../../../kernel/passwords.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { assertInPerson, can, mayHold, setCustomRoles } from '../../../../../kernel/permissions.ts'
import { requestEmailChange } from '../../../../../modules/team/team/server/password-links.ts'
import { currentSessionId } from '../../../../../modules/team/team/server/confirm-identity.ts'
import { listAudit } from '../../../../../modules/audit/audit/server/index.ts'
import { recordAudit } from '../../../../../kernel/events/index.ts'
import {
  allowPasskeyAddition,
  changePassword,
  createApiToken,
  createTeamMember,
  disableTwoFactor,
  getCurrentTeamMember,
  setOwnLocale,
  deleteTeamMember,
  listApiTokens,
  listAutomationActions,
  listTeamMembers,
  resolveApiToken,
  resolveSession,
  revokeApiToken,
  signIn as signInUser,
  startTwoFactor,
  signOut,
  updateOwnProfile,
  updateTeamMember
} from '../../../../../modules/team/team/server/team.ts'
import { moduleActor, SYSTEM_ACTOR_ID } from '../../../../../kernel/actor.ts'
import { updateSettings } from '../../../../../modules/settings/settings/server/settings.ts'
import { cookiesOf } from '../../../../testing/team-auth.ts'
import { testContext } from '../../../../testing/context.ts'

// Integration tests against Postgres (kernel/db/testing.ts).

const PASSWORD = 'a long enough password'
const DAY = 24 * 60 * 60 * 1000

describe('team service', () => {
  let test: TestDatabase
  let auth: TeamAuth
  /** The rate limits' counters (the password checks on the account steps count on them). */
  let ports: ReturnType<typeof memoryCoordination>

  beforeEach(async () => {
    test = await createTestDatabase()
    ports = memoryCoordination()
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor'], via: ServiceContext['via'] = 'admin'): ServiceContext => testContext(test.db, {
    actor,
    via,
    get rebuild(): never {
      throw new Error('unused')
    },
    counters: ports.counters
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, 'cli')
  const as = (teamMember: TeamMember) => context({ id: teamMember.id, role: teamMember.role, name: teamMember.name })
  const anonymous = () => context(null)

  const create = (email: string, role: TeamRole, withPassword = true) =>
    createTeamMember(system(), { email, name: email, role, ...(withPassword ? { password: PASSWORD } : {}) })
  /** Signs in and returns the team member and the browser's cookie header. */
  const signIn = async (email: string, password = PASSWORD) => {
    const result = await signInUser(anonymous(), auth, { email, password }, new Headers())
    if (result.value.twoFactorRequired) throw new Error('two-factor is on')
    return { teamMember: result.value.teamMember, cookie: cookiesOf(result.headers) }
  }
  const actorOf = async (cookie: Headers) => (await resolveSession(anonymous(), auth, cookie)).value
  const sessionsOf = (memberId: string) => test.owner.select().from(tables.teamSessions).where(eq(tables.teamSessions.memberId, memberId))

  async function expectCode(promise: Promise<unknown>, code: ErrorCode) {
    await expect(promise).rejects.toMatchObject({ name: 'ShadeError', code })
  }

  it('signs in case-insensitively, opens a session and audits it', async () => {
    await create('ann@example.com', 'admin')
    const { teamMember, cookie } = await signIn('ANN@Example.com')
    expect(teamMember.lastLoginAt).not.toBeNull()
    expect(cookie.get('cookie')).toMatch(/shade\.session_token=/)

    expect(await actorOf(cookie)).toMatchObject({ id: teamMember.id, role: 'admin' })
    expect(await sessionsOf(teamMember.id)).toHaveLength(1)

    const audit = await listAudit(as(teamMember), { action: 'team.login' })
    expect(audit.total).toBe(1)
    expect(audit.items[0]!.actorId).toBe(teamMember.id)
    // The IP is kept hashed, never as is (like form submissions and bookings).
    expect(audit.items[0]!.meta).toHaveProperty('ipHash')
    expect(audit.items[0]!.meta).not.toHaveProperty('ip')
  })

  it('fails every bad sign-in identically, without revealing accounts by timing', async () => {
    await create('ann@example.com', 'admin')
    const old = await create('old@example.com', 'editor')
    await updateTeamMember(system(), old.id, { active: false })
    await create('bot@example.com', 'ai', false)
    await create('invite@example.com', 'editor', false)

    const timed = async (email: string, password: string) => {
      const start = performance.now()
      await expect(signIn(email, password)).rejects.toMatchObject({ code: 'UNAUTHORIZED', message: 'Invalid email or password' })
      return performance.now() - start
    }
    const wrong = await timed('ann@example.com', 'wrong password')
    const unknown = await timed('nobody@example.com', PASSWORD)
    await timed('old@example.com', PASSWORD)
    await timed('bot@example.com', PASSWORD)
    await timed('invite@example.com', PASSWORD)
    // An unknown email still costs a scrypt run (tens of ms), not just a query.
    expect(unknown).toBeGreaterThan(wrong / 3)
    // Refused accounts got no session.
    expect(await sessionsOf(old.id)).toHaveLength(0)
  })

  it('audits every failed sign-in with the address tried and the IP hashed (decision 0018)', async () => {
    const ann = await create('ann@example.com', 'admin')
    const vault = { hash: (value: string) => `hash-of-${value.length}`, seal: () => '', open: () => '' } as unknown as NonNullable<ServiceContext['vault']>
    await expect(signInUser(Object.create(anonymous(), { vault: { value: vault } }) as ServiceContext, auth, { email: 'Ann@Example.com', password: 'wrong password' }, new Headers(), { ip: '203.0.113.5' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(signInUser(anonymous(), auth, { email: 'nobody@example.com', password: PASSWORD }, new Headers())).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const failed = await listAudit(as(ann), { action: 'team.login-failed', order: 'asc' })
    expect(failed.items).toMatchObject([
      { actorId: null, targetType: 'team-member', summary: 'Failed sign-in', meta: { email: 'ann@example.com', ipHash: 'hash-of-11', method: 'password' } },
      { actorId: null, meta: { email: 'nobody@example.com', ipHash: null } }
    ])
    expect(JSON.stringify(failed.items)).not.toContain('203.0.113.5')
    // A successful sign-in is not a failure.
    await signIn('ann@example.com')
    expect((await listAudit(as(ann), { action: 'team.login-failed' })).total).toBe(2)
  })

  it('expires sessions and extends them when used (sliding expiry)', async () => {
    const ann = await create('ann@example.com', 'admin')
    const { cookie } = await signIn('ann@example.com')
    const setExpiry = (ms: number) =>
      test.owner.update(tables.teamSessions).set({ expiresAt: new Date(Date.now() + ms) }).where(eq(tables.teamSessions.memberId, ann.id))

    const fresh = await resolveSession(anonymous(), auth, cookie) // used within the last day: no new cookie
    expect(fresh.value).not.toBeNull()
    expect(fresh.headers.getSetCookie()).toHaveLength(0)

    await setExpiry(2 * DAY) // idle for 12 days: extended to a full TTL, with a renewed cookie
    const renewed = await resolveSession(anonymous(), auth, cookie)
    expect(renewed.value).not.toBeNull()
    expect(renewed.headers.getSetCookie().join()).toMatch(/shade\.session_token=/)
    const [session] = await sessionsOf(ann.id)
    expect(session!.expiresAt.getTime()).toBeGreaterThan(Date.now() + SESSION_TTL_SECONDS * 1000 - 60_000)

    // A background poll (the admin's badges, every minute) reads the session but never extends it (Dimitri, 13
    // November 2026): an idle open tab ends at the idle limit.
    await setExpiry(2 * DAY)
    const polled = await resolveSession(anonymous(), auth, cookie, { refresh: false })
    expect(polled.value).not.toBeNull()
    expect(polled.headers.getSetCookie()).toHaveLength(0)
    expect((await sessionsOf(ann.id))[0]!.expiresAt.getTime()).toBeLessThan(Date.now() + 3 * DAY)

    await setExpiry(-1000)
    expect(await actorOf(cookie)).toBeNull()

    for (const value of ['', 'shade.session_token=garbage', 'shade.session_token=a.b']) {
      expect(await actorOf(new Headers({ cookie: value }))).toBeNull()
    }
  })

  it('signs out idempotently and audits once', async () => {
    await create('ann@example.com', 'admin')
    const { cookie } = await signIn('ann@example.com')
    await signOut(anonymous(), auth, cookie)
    await signOut(anonymous(), auth, cookie)
    expect(await actorOf(cookie)).toBeNull()
    const audit = await listAudit(system(), { action: 'team.logout' })
    expect(audit.total).toBe(1)
    expect(audit.items[0]!.actorName).toBe('ann@example.com')
  })

  it('ends the sessions of a deactivated teamMember', async () => {
    await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    const { cookie } = await signIn('ed@example.com')
    await updateTeamMember(system(), ed.id, { active: false })
    expect(await actorOf(cookie)).toBeNull()
    expect(await sessionsOf(ed.id)).toHaveLength(0)
  })

  it('never removes the last active admin and blocks self-lockout', async () => {
    const ann = await create('ann@example.com', 'admin')
    await expectCode(updateTeamMember(system(), ann.id, { role: 'editor' }), 'CONFLICT')
    await expectCode(updateTeamMember(system(), ann.id, { active: false }), 'CONFLICT')

    await create('bob@example.com', 'admin')
    await expectCode(updateTeamMember(as(ann), ann.id, { role: 'editor' }), 'CONFLICT')
    await expectCode(updateTeamMember(as(ann), ann.id.toUpperCase(), { active: false }), 'CONFLICT')
    expect((await updateTeamMember(as(ann), ann.id, { name: 'Ann' })).name).toBe('Ann')
  })

  it('answers NOT_FOUND for a malformed or unknown id, and CONFLICT for an address another member has', async () => {
    await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    for (const id of ['not-a-uuid', '', '00000000-0000-4000-8000-000000000001']) {
      await expect(updateTeamMember(system(), id, { name: 'Nobody' }), id).rejects.toMatchObject({ code: 'NOT_FOUND', key: 'team.errors.memberNotFound' })
    }
    for (const email of ['ann@example.com', 'ANN@example.com']) {
      await expect(updateTeamMember(system(), ed.id, { email }), email).rejects.toMatchObject({ code: 'CONFLICT', key: 'team.errors.emailTaken' })
    }
    expect(await getCurrentTeamMember(as(ed))).toMatchObject({ email: 'ed@example.com' })
  })

  it('writes and audits nothing when nothing changes', async () => {
    await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    const entries = async () => (await listAudit(system(), { action: 'team.manage' })).total
    const before = await entries()
    const unchanged: [string, Parameters<typeof updateTeamMember>[2]][] = [
      ['nothing', {}],
      ['the same email', { email: 'ed@example.com' }],
      ['the same name', { name: ed.name }],
      ['the same role and flag', { role: 'editor', active: true }],
      ['the same custom role', { customRole: null }],
      ['the form as read', { name: ed.name, baseUpdatedAt: ed.updatedAt }]
    ]
    for (const [what, change] of unchanged) {
      expect(await updateTeamMember(system(), ed.id, change), what).toEqual(ed)
    }
    expect(await entries()).toBe(before)
  })

  it('audits a change with the fields it changed, from and to, once per update', async () => {
    await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    await updateTeamMember(system(), ed.id, { email: 'eddie@example.com', name: 'Eddie', role: 'admin' })
    await updateTeamMember(system(), ed.id, { active: false })
    const entries = (await listAudit(system(), { action: 'team.manage', order: 'asc' })).items.filter(item => item.targetId === ed.id)
    expect(entries.map(item => ({ summary: item.summary, targetType: item.targetType, meta: item.meta }))).toEqual([
      expect.objectContaining({ summary: 'Created teamMember ed@example.com (editor)' }),
      {
        summary: 'Updated teamMember eddie@example.com',
        targetType: 'team-member',
        meta: { changes: { email: { from: 'ed@example.com', to: 'eddie@example.com' }, name: { from: 'ed@example.com', to: 'Eddie' }, role: { from: 'editor', to: 'admin' } } }
      },
      { summary: 'Updated teamMember eddie@example.com', targetType: 'team-member', meta: { changes: { active: { from: true, to: false } } } }
    ])
  })

  it('keeps one admin when two are demoted at the same moment', async () => {
    const admins = [await create('ann@example.com', 'admin'), await create('bob@example.com', 'admin')]
    const results = await Promise.allSettled(admins.map(admin => updateTeamMember(system(), admin.id, { role: 'editor' })))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ code: 'CONFLICT' })
    const [left] = await test.owner.select({ n: sql<number>`count(*)::int` }).from(tables.teamMembers)
      .where(sql`role = 'admin' and active`)
    expect(left!.n).toBe(1)
  })

  it('refuses a save from a form read before another admin changed the member, and a sign-in is no change (concurrency pass CP1)', async () => {
    const ann = await create('ann@example.test', 'admin')
    const xena = await create('xena@example.test', 'admin')
    // Ann demotes Xena; Bob's form, open from before, changes only her name.
    const demoted = await updateTeamMember(as(ann), xena.id, { role: 'editor', baseUpdatedAt: xena.updatedAt })
    expect(demoted.updatedAt).not.toBe(xena.updatedAt)
    await expect(updateTeamMember(system(), xena.id, { name: 'Xena Warrior', baseUpdatedAt: xena.updatedAt })).rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect(await getCurrentTeamMember(as(demoted))).toMatchObject({ role: 'editor', name: 'xena@example.test' })

    // Xena signs in meanwhile: the form read before still saves.
    await signIn('xena@example.test')
    expect(await updateTeamMember(system(), xena.id, { name: 'Xena Warrior', baseUpdatedAt: demoted.updatedAt })).toMatchObject({ role: 'editor', name: 'Xena Warrior' })
  })

  it('makes an MCP token wait for its owner\'s role change at the same moment, then refuses it (concurrency pass CP1)', async () => {
    const bot = await create('bot@example.test', 'ai', false)
    let creating: Promise<unknown> | null = null
    await test.owner.transaction(async (tx) => {
      // An admin makes the AI account an editor, as updateTeamMember does: the row held, its MCP tokens dropped.
      await tx.select().from(tables.teamMembers).where(eq(tables.teamMembers.id, bot.id)).for('update')
      await tx.delete(tables.apiTokens).where(and(eq(tables.apiTokens.teamMemberId, bot.id), eq(tables.apiTokens.kind, 'mcp')))
      creating = createApiToken(system(), { name: 'Claude', kind: 'mcp', teamMemberId: bot.id, expiresAt: null }).catch((caught: unknown) => caught)
      await new Promise(resolve => setTimeout(resolve, 150))
      await tx.update(tables.teamMembers).set({ role: 'editor' }).where(eq(tables.teamMembers.id, bot.id))
    })
    expect(await creating).toMatchObject({ name: 'ShadeError', code: 'VALIDATION', issues: [{ path: 'kind', key: 'team.errors.mcpNeedsAi' }] })
    expect(await test.owner.select().from(tables.apiTokens).where(eq(tables.apiTokens.teamMemberId, bot.id))).toEqual([])
  })

  it('enforces the createTeamMember rules and stores the password as a credential account', async () => {
    const ann = await create('ann@example.com', 'admin')
    await expectCode(createTeamMember(system(), { email: 'ANN@example.com', name: 'Again', role: 'editor' }), 'CONFLICT')
    await expectCode(createTeamMember(system(), { email: 'bot@example.com', name: 'Bot', role: 'ai', password: PASSWORD }), 'VALIDATION')
    await expectCode(createTeamMember(system(), { email: 'x@example.com', name: 'X', role: 'editor', password: 'short' }), 'VALIDATION')
    await expectCode(createTeamMember(system(), { email: 'x@example.com', name: '   ', role: 'editor' }), 'VALIDATION')

    const ed = await create('ed@example.com', 'editor')
    await expectCode(createTeamMember(as(ed), { email: 'y@example.com', name: 'Y', role: 'admin' }), 'FORBIDDEN')
    await expectCode(createTeamMember(anonymous(), { email: 'y@example.com', name: 'Y', role: 'admin' }), 'UNAUTHORIZED')

    const [account] = await test.owner.select().from(tables.teamCredentials)
      .where(and(eq(tables.teamCredentials.memberId, ann.id), eq(tables.teamCredentials.providerId, 'credential')))
    expect(await verifyPassword(PASSWORD, account!.password!)).toBe(true)
    const audit = await listAudit(system(), { action: 'team.manage' })
    expect(JSON.stringify(audit.items)).not.toContain(PASSWORD)
  })

  it('opens no session for an AI team member, even with a password left in place, and does for the other roles', async () => {
    const ed = await create('ed@example.com', 'editor')
    await create('ann@example.com', 'admin')
    expect((await signIn('ann@example.com')).teamMember.role).toBe('admin')
    // `updateTeamMember` removes the password; set by hand, the session itself is still refused.
    await test.owner.update(tables.teamMembers).set({ role: 'ai' }).where(eq(tables.teamMembers.id, ed.id))
    await expect(signIn('ed@example.com')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(await sessionsOf(ed.id)).toHaveLength(0)
    await test.owner.update(tables.teamMembers).set({ role: 'editor' }).where(eq(tables.teamMembers.id, ed.id))
    expect((await signIn('ed@example.com')).teamMember.role).toBe('editor')
  })

  it('ends sessions and removes the password when becoming ai, revokes mcp tokens when leaving it', async () => {
    await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    const { cookie } = await signIn('ed@example.com')

    await updateTeamMember(system(), ed.id, { role: 'ai' })
    expect(await actorOf(cookie)).toBeNull()
    expect(await test.owner.select().from(tables.teamCredentials).where(eq(tables.teamCredentials.memberId, ed.id))).toHaveLength(0)

    const token = await createApiToken(system(), { name: 'claude', kind: 'mcp', teamMemberId: ed.id })
    await updateTeamMember(system(), ed.id, { role: 'editor' })
    expect(await resolveApiToken(anonymous(), token.raw, 'mcp')).toBeNull()
  })

  it('counts the password checks of the account steps per member, 5 in 15 minutes, and audits a wrong password as a failed sign-in (security review S1)', async () => {
    const ann = await create('ann@example.com', 'admin')
    const { cookie } = await signIn('ann@example.com')
    const wrong = { password: 'wrong password' }
    await expectCode(allowPasskeyAddition(as(ann), auth, wrong, cookie), 'VALIDATION')
    await expectCode(startTwoFactor(as(ann), auth, wrong, cookie), 'VALIDATION')
    await expectCode(disableTwoFactor(as(ann), auth, wrong, cookie), 'VALIDATION')
    await expectCode(changePassword(as(ann), auth, { currentPassword: 'wrong password', newPassword: 'another long password' }, cookie), 'VALIDATION')
    await expectCode(requestEmailChange(as(ann), { email: 'ann.new@example.com', currentPassword: 'wrong password' }), 'VALIDATION')
    // Every try counts, as when signing in again: the sixth waits, with the right password too.
    await expectCode(startTwoFactor(as(ann), auth, { password: PASSWORD }, cookie), 'RATE_LIMITED')
    await expectCode(changePassword(as(ann), auth, { currentPassword: PASSWORD, newPassword: 'another long password' }, cookie), 'RATE_LIMITED')

    // Each wrong password is a failed sign-in, by the member, with their address.
    const failed = await listAudit(as(ann), { action: 'team.login-failed' })
    expect(failed.total).toBe(5)
    expect(failed.items[0]).toMatchObject({ actorId: ann.id, meta: { email: 'ann@example.com', method: 'password-check' } })

    // Another member counts on their own.
    const bea = await create('bea@example.com', 'editor')
    const beaSession = await signIn('bea@example.com')
    expect((await startTwoFactor(as(bea), auth, { password: PASSWORD }, beaSession.cookie)).totpURI).toMatch(/^otpauth:/)
  })

  it('changes your own password, ends your other sessions and keeps you signed in', async () => {
    const ann = await create('ann@example.com', 'admin')
    const first = await signIn('ann@example.com')
    const second = await signIn('ann@example.com')
    const newPassword = 'another long password'

    await expectCode(changePassword(as(ann), auth, { currentPassword: 'wrong password', newPassword }, second.cookie), 'VALIDATION')
    await expectCode(changePassword(as(ann), auth, { newPassword }, second.cookie), 'VALIDATION')

    const issued = await changePassword(as(ann), auth, { currentPassword: PASSWORD, newPassword }, second.cookie)
    expect(issued?.getSetCookie().join()).toMatch(/shade\.session_token=/)
    expect(await actorOf(first.cookie)).toBeNull()
    expect(await actorOf(cookiesOf(issued!))).not.toBeNull()
    await expectCode(signIn('ann@example.com'), 'UNAUTHORIZED')
    await signIn('ann@example.com', newPassword)

    // A differently-cased own id is still "self": the current password is still required.
    await expectCode(changePassword(as(ann), auth, { memberId: ann.id.toUpperCase(), newPassword: 'third long password' }, second.cookie), 'VALIDATION')
  })

  it('lets admins set another teamMember\'s password', async () => {
    const ann = await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    const invited = await create('invite@example.com', 'editor', false)
    const { cookie } = await signIn('ed@example.com')

    await expectCode(changePassword(as(ed), auth, { memberId: ann.id, newPassword: 'an editor attempt' }, new Headers()), 'FORBIDDEN')
    expect(await changePassword(as(ann), auth, { memberId: ed.id, newPassword: 'set by the admin' }, new Headers())).toBeNull()
    expect(await actorOf(cookie)).toBeNull()
    await signIn('ed@example.com', 'set by the admin')

    // A team member created without a password gets one.
    await changePassword(as(ann), auth, { memberId: invited.id, newPassword: 'first password set' }, new Headers())
    await signIn('invite@example.com', 'first password set')
  })

  it('creates, limits by kind, expires and revokes API tokens', async () => {
    const ann = await create('ann@example.com', 'admin')
    const bot = await create('bot@example.com', 'ai', false)

    const read = await createApiToken(as(ann), { name: 'site build', kind: 'read' })
    expect(read.token.prefix).toBe(read.raw.slice(0, 10))
    expect(read.token.teamMemberId).toBe(ann.id)
    const reader = await resolveApiToken(anonymous(), read.raw, 'content')
    expect(reader).toMatchObject({ id: ann.id, role: 'admin', token: { kind: 'read', actions: [] } })
    // An admin's read token is not an admin: it reads, and nothing else.
    expect(can(reader, 'content.read')).toBe(true)
    expect(can(reader, 'team.manage')).toBe(false)
    await expectCode(createApiToken(context(reader), { name: 'escalate', kind: 'read' }), 'FORBIDDEN')
    expect(await resolveApiToken(anonymous(), read.raw, 'mcp')).toBeNull()
    expect(await resolveApiToken(anonymous(), read.raw, 'data')).toBeNull()
    expect(can(reader, 'build.report')).toBe(false)

    // A build token reads like a read token, and may also report builds.
    const build = await createApiToken(as(ann), { name: 'site runner', kind: 'build' })
    const builder = await resolveApiToken(anonymous(), build.raw, 'content')
    expect(builder).toMatchObject({ id: ann.id, role: 'admin', token: { kind: 'build', actions: [] } })
    expect(await resolveApiToken(anonymous(), build.raw, 'content')).toMatchObject({ token: { kind: 'build' } })
    expect(await resolveApiToken(anonymous(), build.raw, 'mcp')).toBeNull()
    expect(await resolveApiToken(anonymous(), build.raw, 'data')).toBeNull()
    expect(can(builder, 'content.read')).toBe(true)
    expect(can(builder, 'build.report')).toBe(true)
    expect(can(builder, 'rebuild.trigger')).toBe(false)
    await revokeApiToken(as(ann), build.token.id)

    // AI never gets a human's permissions.
    await expectCode(createApiToken(as(ann), { name: 'mcp', kind: 'mcp' }), 'VALIDATION')
    const mcp = await createApiToken(as(ann), { name: 'claude', kind: 'mcp', teamMemberId: bot.id })
    expect(await resolveApiToken(anonymous(), mcp.raw, 'mcp')).toMatchObject({ role: 'ai' })

    const past = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    await expectCode(createApiToken(as(ann), { name: 'old', kind: 'read', expiresAt: past }), 'VALIDATION')
    const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const expiring = await createApiToken(as(ann), { name: 'soon', kind: 'read', expiresAt: soon })
    await test.owner.update(tables.apiTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.apiTokens.id, expiring.token.id))
    expect(await resolveApiToken(anonymous(), expiring.raw, 'content')).toBeNull()

    const list = await listApiTokens(as(ann))
    expect(list.map(t => t.name)).toEqual(['soon', 'claude', 'site build'])
    expect(list[2]!.lastUsedAt).not.toBeNull()
    expect(JSON.stringify(list)).not.toContain('tokenHash')

    await revokeApiToken(as(ann), read.token.id)
    expect(await resolveApiToken(anonymous(), read.raw, 'content')).toBeNull()
    await expectCode(revokeApiToken(as(ann), read.token.id), 'NOT_FOUND')
    await expectCode(revokeApiToken(as(ann), 'not-a-uuid'), 'NOT_FOUND')
  })

  // Read and publish speed RP4: the token's touch is one write a minute, not one UPDATE on every request.
  it('writes the last use of a token only when the one stored is older than the interval', async () => {
    const ann = await create('ann@example.com', 'admin')
    const read = await createApiToken(as(ann), { name: 'site build', kind: 'read' })
    const updates: string[] = []
    const client = test.db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
    client.options.debug = (_connection, query) => {
      if (/^update "api_tokens"/.test(query.trim())) updates.push(query)
    }
    const lastUsed = async () => (await test.owner.select({ at: tables.apiTokens.lastUsedAt }).from(tables.apiTokens).where(eq(tables.apiTokens.id, read.token.id)))[0]!.at
    try {
      // Never used: written at the first use; then not again within the minute.
      expect(await resolveApiToken(anonymous(), read.raw, 'content')).not.toBeNull()
      const first = await lastUsed()
      expect(first).not.toBeNull()
      expect(await resolveApiToken(anonymous(), read.raw, 'content')).not.toBeNull()
      expect(await resolveApiToken(anonymous(), read.raw, 'content')).not.toBeNull()
      expect(updates).toHaveLength(1)
      expect(await lastUsed()).toEqual(first)

      // Older than the interval: written again.
      await test.owner.update(tables.apiTokens).set({ lastUsedAt: new Date(Date.now() - 61_000) }).where(eq(tables.apiTokens.id, read.token.id))
      updates.length = 0
      expect(await resolveApiToken(anonymous(), read.raw, 'content')).not.toBeNull()
      expect(updates).toHaveLength(1)
      expect((await lastUsed())!.getTime()).toBeGreaterThan(Date.now() - 5_000)
    } finally {
      client.options.debug = undefined
    }
  })

  it('makes automation tokens that act as their owner, within the actions chosen and never past them (decision 0010 point 14)', async () => {
    const ann = await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    await create('bo@example.com', 'admin')
    const inAMonth = new Date(Date.now() + 30 * DAY).toISOString()
    const make = (actions: string[], extra: Record<string, unknown> = {}) =>
      createApiToken(as(ann), { name: 'site content', kind: 'automation', expiresAt: inAMonth, actions, ...extra })

    // What it may be given: the admin's own actions, never what stays with people.
    const offered = await listAutomationActions(as(ann))
    expect(offered).toEqual(expect.arrayContaining(['media.read', 'media.upload', 'settings.update', 'packages.manage']))
    for (const action of ['team.read', 'team.manage', 'tokens.read', 'tokens.manage', 'programs.read', 'programs.manage', 'accounts.roles', 'errors.manage', 'build.report']) {
      expect(offered, action).not.toContain(action)
    }
    expect(offered.every(action => mayHold('token', action))).toBe(true)
    await expectCode(listAutomationActions(as(ed)), 'FORBIDDEN')

    // It must expire, name at least one action, take only offered ones, and belong to whoever makes it.
    await expectCode(make(['media.read'], { expiresAt: null }), 'VALIDATION')
    await expectCode(createApiToken(as(ann), { name: 'x', kind: 'automation', actions: ['media.read'] }), 'VALIDATION')
    await expectCode(make([]), 'VALIDATION')
    await expectCode(make(['media.read', 'tokens.manage']), 'VALIDATION')
    await expectCode(make(['team.manage']), 'VALIDATION')
    await expectCode(make(['no.such-action']), 'VALIDATION')
    await expectCode(make(['media.read'], { teamMemberId: ed.id }), 'VALIDATION')
    await expectCode(createApiToken(as(ann), { name: 'x', kind: 'read', actions: ['media.read'] }), 'VALIDATION')
    // The CLI's system actor is nobody: it can make none.
    await expectCode(createApiToken(system(), { name: 'x', kind: 'automation', expiresAt: inAMonth, actions: ['media.read'] }), 'NOT_FOUND')

    const made = await make(['media.read', 'media.upload', 'settings.read', 'media.read'])
    expect(made.token).toMatchObject({ kind: 'automation', teamMemberId: ann.id, actions: ['media.read', 'media.upload', 'settings.read'] })
    expect((await listApiTokens(as(ann))).find(token => token.id === made.token.id)?.actions).toEqual(['media.read', 'media.upload', 'settings.read'])
    const [entry] = (await listAudit(as(ann), { action: 'tokens.manage' })).items
    expect(entry).toMatchObject({ summary: `Created automation token site content for ${ann.email}`, meta: { kind: 'automation', actions: ['media.read', 'media.upload', 'settings.read'] } })
    expect(JSON.stringify(entry)).not.toContain(made.raw)

    // Only where an automation token is asked for: never as a read, data, build or MCP token.
    for (const kind of ['content', 'data', 'mcp'] as const) expect(await resolveApiToken(anonymous(), made.raw, kind), kind).toBeNull()
    const actor = await resolveApiToken(anonymous(), made.raw, 'admin')
    expect(actor).toMatchObject({ id: ann.id, role: 'admin', token: { kind: 'automation', actions: ['media.read', 'media.upload', 'settings.read'] } })
    expect(can(actor, 'media.upload')).toBe(true)
    expect(can(actor, 'media.delete')).toBe(false)
    expect(can(actor, 'settings.update')).toBe(false)
    // Nothing that stays with people, whatever its list says.
    const forged = { ...actor!, token: { kind: 'automation' as const, actions: ['team.manage', 'tokens.manage', 'tokens.read', 'programs.manage', 'accounts.roles', 'errors.manage', 'media.read'] } }
    for (const action of ['team.manage', 'tokens.manage', 'tokens.read', 'programs.manage', 'accounts.roles', 'errors.manage'] as const) expect(can(forged, action), action).toBe(false)
    await expectCode(createApiToken(context(forged, 'api'), { name: 'escalate', kind: 'read' }), 'FORBIDDEN')
    await expectCode(listApiTokens(context(forged, 'api')), 'FORBIDDEN')
    // Never its owner's own account, nor signing in again.
    const token = context(actor, 'api')
    expect(() => assertInPerson(actor)).toThrow()
    await expectCode(setOwnLocale(token, { locale: 'nl' }), 'FORBIDDEN')
    await expectCode(updateOwnProfile(token, { name: 'Bot' }), 'FORBIDDEN')
    await expectCode(changePassword(token, auth, { currentPassword: PASSWORD, newPassword: 'another long password' }, new Headers()), 'FORBIDDEN')
    await expectCode(disableTwoFactor(token, auth, { password: PASSWORD }, new Headers()), 'FORBIDDEN')
    await expectCode(requestEmailChange(token, { email: 'new@example.com', currentPassword: PASSWORD }), 'FORBIDDEN')
    const { cookie } = await signIn('ann@example.com')
    await expectCode(currentSessionId(token, auth, cookie), 'FORBIDDEN')

    // Its owner's rights as they are now: an admin made an editor keeps only what both allow.
    await updateTeamMember(system(), ann.id, { role: 'editor' })
    const demoted = await resolveApiToken(anonymous(), made.raw, 'admin')
    expect(demoted).toMatchObject({ role: 'editor' })
    expect(can(demoted, 'media.upload')).toBe(true)
    expect(can(demoted, 'settings.read')).toBe(false)
    // Deactivated, it stops; deleted, it is gone.
    await updateTeamMember(system(), ann.id, { active: false })
    expect(await resolveApiToken(anonymous(), made.raw, 'admin')).toBeNull()
    await updateTeamMember(system(), ann.id, { active: true })
    expect(await resolveApiToken(anonymous(), made.raw, 'admin')).not.toBeNull()
    await deleteTeamMember(system(), ann.id)
    expect(await resolveApiToken(anonymous(), made.raw, 'admin')).toBeNull()
  })

  it('expires and revokes automation tokens like the others', async () => {
    const ann = await create('ann@example.com', 'admin')
    const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const made = await createApiToken(as(ann), { name: 'script', kind: 'automation', expiresAt: soon, actions: ['media.read'] })
    expect(await resolveApiToken(anonymous(), made.raw, 'admin')).not.toBeNull()
    await test.owner.update(tables.apiTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.apiTokens.id, made.token.id))
    expect(await resolveApiToken(anonymous(), made.raw, 'admin')).toBeNull()
    await test.owner.update(tables.apiTokens).set({ expiresAt: new Date(Date.now() + 60_000) }).where(eq(tables.apiTokens.id, made.token.id))
    await revokeApiToken(as(ann), made.token.id)
    expect(await resolveApiToken(anonymous(), made.raw, 'admin')).toBeNull()
    expect((await listAudit(as(ann), { action: 'tokens.manage' })).items[0]).toMatchObject({ summary: 'Revoked token script', meta: { kind: 'automation' } })
  })

  it('lists teamMembers and audit entries with filters, pagination and permissions', async () => {
    const ann = await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    await create('eve@example.com', 'editor')

    // All three match case-insensitively; ordered by name (ann, ed, eve), page 2 holds ed.
    const teamMembers = await listTeamMembers(as(ann), { search: '@EXAMPLE', perPage: 1, page: 2 })
    expect(teamMembers).toMatchObject({ total: 3, page: 2, perPage: 1, items: [{ email: 'ed@example.com' }] })
    expect(JSON.stringify(teamMembers)).not.toContain('passwordHash')
    // Wildcards in the search match literally.
    expect((await listTeamMembers(as(ann), { search: '%' })).total).toBe(0)
    expect((await listTeamMembers(as(ann), { role: 'editor' })).items.map(teamMember => teamMember.email)).toEqual(['ed@example.com', 'eve@example.com'])

    await expectCode(listAudit(as(ed), {}), 'FORBIDDEN')
    const audit = await listAudit(as(ann), { via: 'cli', search: 'eve' })
    expect(audit.total).toBe(1)
    expect(audit.items[0]).toMatchObject({ actorId: null, actorName: 'CLI' })
    const newestFirst = await listAudit(as(ann), {})
    const oldestFirst = await listAudit(as(ann), { order: 'asc' })
    expect(newestFirst.total).toBe(3)
    expect(newestFirst.items[0]!.id).toBe(oldestFirst.items[2]!.id)

    expect(await getCurrentTeamMember(as(ann))).toMatchObject({ email: 'ann@example.com', locale: null, siteTimeZone: 'Europe/Amsterdam' })
    // The admin shows its dates in the site's time zone, which comes with the signed-in team member (UI review 5c).
    const saving = Object.defineProperty(as(ann), 'rebuild', { value: { request: () => {}, flush: async () => {} } })
    await updateSettings(saving, { timeZone: 'America/New_York' })
    expect((await getCurrentTeamMember(as(ann))).siteTimeZone).toBe('America/New_York')
    await expectCode(getCurrentTeamMember(anonymous()), 'UNAUTHORIZED')
  })

  it('deletes an account for good, keeping what they did but not who they are', async () => {
    const ann = await create('ann@example.com', 'admin')
    const bea = await create('bea@example.com', 'editor')
    await createApiToken(as(ann), { name: 'site build', kind: 'read', teamMemberId: bea.id })
    await setOwnLocale(as(bea), { locale: 'nl' }) // an audit entry by Bea

    await expectCode(deleteTeamMember(as(bea), ann.id), 'FORBIDDEN')
    await expectCode(deleteTeamMember(as(ann), ann.id), 'CONFLICT') // not yourself
    await deleteTeamMember(as(ann), bea.id)
    await expectCode(deleteTeamMember(as(ann), bea.id), 'NOT_FOUND')
    expect((await listTeamMembers(as(ann), {})).items.map(teamMember => teamMember.email)).toEqual(['ann@example.com'])
    expect(await test.owner.$count(tables.apiTokens)).toBe(0)

    // Her audit entry stays, pointing at no one but keeping her name as the record of who did it.
    const own = (await listAudit(as(ann), { search: 'admin language' })).items[0]
    expect(own).toMatchObject({ actorId: null, actorName: 'bea@example.com' })
    const deletion = (await listAudit(as(ann), { search: 'Deleted a teamMember account' })).items[0]
    expect(deletion).toMatchObject({ summary: 'Deleted a teamMember account (editor)', targetId: bea.id })
    expect(JSON.stringify(deletion)).not.toContain('bea@')
  })

  it('never deletes the last active admin', async () => {
    const ann = await create('ann@example.com', 'admin')
    const cli = context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, 'cli')
    await expectCode(deleteTeamMember(cli, ann.id), 'CONFLICT')
  })

  it('keeps the admin language each teamMember chose, for emails to them', async () => {
    const bea = await create('bea@example.com', 'editor')
    expect(await setOwnLocale(as(bea), { locale: 'nl' })).toMatchObject({ email: 'bea@example.com', locale: 'nl' })
    expect(await setOwnLocale(as(bea), { locale: 'nl' })).toMatchObject({ locale: 'nl' }) // unchanged: no second entry
    const entries = (await listAudit(system(), { action: 'team.update', search: 'admin language' })).items
    expect(entries).toHaveLength(1)
    await expectCode(setOwnLocale(as(bea), { locale: 'de' } as never), 'VALIDATION')
    await expectCode(setOwnLocale(anonymous(), { locale: 'en' }), 'UNAUTHORIZED')
  })

  it('never lets a person pass as a plugin: no "package:" names, and the audit log marks a plugin by its role (decision 0011)', async () => {
    const bea = await create('bea@example.com', 'editor')
    for (const name of ['package:storefront', 'Package:storefront', 'package :storefront']) {
      await expectCode(updateOwnProfile(as(bea), { name }), 'VALIDATION')
      await expectCode(createTeamMember(system(), { email: 'p@example.com', name, role: 'editor', password: PASSWORD }), 'VALIDATION')
      await expectCode(updateTeamMember(system(), bea.id, { name }), 'VALIDATION')
    }
    expect(await updateOwnProfile(as(bea), { name: 'Bea, plugin: none' })).toMatchObject({ name: 'Bea, plugin: none' })
    // A name chosen before this rule, or given to an actor some other way, is still only a name.
    await test.db.transaction(tx => recordAudit({ db: tx }, { actor: { id: bea.id, role: 'editor', name: 'package:storefront' }, via: 'admin' }, { action: 'team.update', targetType: 'team-member', summary: 'Spoofed' }))
    await test.db.transaction(tx => recordAudit({ db: tx }, { actor: moduleActor('storefront'), via: 'api' }, { action: 'team.update', targetType: 'team-member', summary: 'By the plugin' }))
    const spoofed = (await listAudit(system(), { search: 'Spoofed' })).items
    const real = (await listAudit(system(), { search: 'By the plugin' })).items
    expect(spoofed).toMatchObject([{ actorId: bea.id, actorName: 'package:storefront', actorModule: null }])
    expect(real).toMatchObject([{ actorId: null, actorName: 'package:storefront', actorModule: 'storefront' }])
  })

  it('refuses a plugin acting as itself where any signed-in teamMember may go (decision 0011)', async () => {
    const plugin = context(moduleActor('storefront'), 'api')
    await expectCode(getCurrentTeamMember(plugin), 'FORBIDDEN')
    await expectCode(setOwnLocale(plugin, { locale: 'nl' }), 'FORBIDDEN')
    await expectCode(updateOwnProfile(plugin, { name: 'Shop' }), 'FORBIDDEN')
  })

  // The principal is read once per request (decision 0019 point 8.3): who acts is fixed for the request in flight, never
  // longer. What their role grants is read at every check, and the next request reads who they are again.
  describe('a token revoked or a role changed while a request runs', () => {
    /** A request as the API makes it from a token (`contextFromToken`): its own step, the principal bound once. */
    const requestWith = async (raw: string) => bindPrincipal(openStep(anonymous()), await resolveApiToken(anonymous(), raw, 'admin'))

    it('keeps the request in flight as it began, and refuses the next one', async () => {
      const ann = await create('ann@example.com', 'admin')
      const made = await createApiToken(as(ann), { name: 'sync', kind: 'automation', expiresAt: new Date(Date.now() + DAY).toISOString(), actions: ['media.read'] })
      const request = await requestWith(made.raw)
      expect(principalOf(request)!.actor).toMatchObject({ id: ann.id, token: { kind: 'automation' } })

      await revokeApiToken(as(ann), made.token.id)
      // The request in flight finishes with the principal it was made with: the window is that one request.
      expect(can(request.actor, 'media.read')).toBe(true)
      expect(principalOf(request)!.actor).toMatchObject({ id: ann.id })
      // The next request is anonymous: the token is no longer resolved.
      expect(principalOf(await requestWith(made.raw))!.actor).toBeNull()
    })

    it('reads a new role on the next request, a deactivation too, and a team role’s grants at once', async () => {
      await create('ann@example.com', 'admin')
      const eda = await create('eda@example.com', 'admin')
      const made = await createApiToken(as(eda), { name: 'sync', kind: 'automation', expiresAt: new Date(Date.now() + DAY).toISOString(), actions: ['media.read', 'media.upload'] })
      const request = await requestWith(made.raw)
      expect(can(request.actor, 'media.upload')).toBe(true)

      // The role itself is who they are: the request in flight keeps it, the next request reads the new one.
      await updateTeamMember(system(), eda.id, { role: 'editor' })
      expect(principalOf(request)!.actor).toMatchObject({ role: 'admin' })
      expect(can(request.actor, 'media.upload')).toBe(true)
      const next = await requestWith(made.raw)
      expect(principalOf(next)!.actor).toMatchObject({ role: 'editor' })

      // What a team role grants is read at every check: a grant taken away counts in the request in flight.
      await test.owner.insert(tables.teamRoles).values({ key: 'reader', name: 'Reader' })
      setCustomRoles([{ key: 'reader', grants: [{ action: 'media.read' }, { action: 'media.upload' }] }])
      await updateTeamMember(system(), eda.id, { customRole: 'reader' })
      const reader = await requestWith(made.raw)
      expect(principalOf(reader)!.actor).toMatchObject({ role: 'editor', customRole: 'reader' })
      expect(can(reader.actor, 'media.upload')).toBe(true)
      setCustomRoles([{ key: 'reader', grants: [{ action: 'media.read' }] }])
      expect(can(reader.actor, 'media.upload')).toBe(false)
      setCustomRoles([])

      await updateTeamMember(system(), eda.id, { active: false })
      expect(principalOf(await requestWith(made.raw))!.actor).toBeNull()
    })
  })
})
