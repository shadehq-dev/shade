import { tables } from '../../../platform/db'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import type { Role, User } from '../shared/auth'
import type { ErrorCode } from '../../../platform/common'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { hashToken, verifyPassword } from './crypto'
import { noopHooks } from '../../../platform/hooks'
import { listAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import {
  changePassword,
  createApiToken,
  createUser,
  getCurrentUser,
  listApiTokens,
  listUsers,
  login,
  logout,
  resolveApiToken,
  resolveSession,
  revokeApiToken,
  SESSION_TTL_MS,
  updateUser
} from './users'

// Integration tests against Postgres: skipped unless SHADE_TEST_DATABASE_URL is set (see @shadecms/db/testing).

const PASSWORD = 'a long enough password'
const DAY = 24 * 60 * 60 * 1000

describe.skipIf(!TEST_DATABASE_URL)('users service', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor'], via: ServiceContext['via'] = 'admin'): ServiceContext => ({
    db: test.db,
    actor,
    via,
    get storage(): never {
      throw new Error('unused')
    },
    get deploy(): never {
      throw new Error('unused')
    },
    hooks: noopHooks
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, 'cli')
  const as = (user: User) => context({ id: user.id, role: user.role, name: user.name })
  const anonymous = () => context(null)

  const create = (email: string, role: Role, withPassword = true) =>
    createUser(system(), { email, name: email, role, ...(withPassword ? { password: PASSWORD } : {}) })
  const signIn = (email: string, password = PASSWORD) => login(anonymous(), { email, password }, {})

  async function expectCode(promise: Promise<unknown>, code: ErrorCode) {
    await expect(promise).rejects.toMatchObject({ name: 'ShadeError', code })
  }

  it('logs in case-insensitively and opens a session stored by hash', async () => {
    await create('ann@example.com', 'admin')
    const result = await signIn('ANN@Example.com')
    expect(result.user.lastLoginAt).not.toBeNull()
    expect(result.sessionToken).toMatch(/^vss_/)

    const session = await resolveSession(anonymous(), result.sessionToken)
    expect(session).toMatchObject({ actor: { id: result.user.id, role: 'admin' }, renewed: false })
    const stored = await test.db.select().from(tables.sessions).where(eq(tables.sessions.id, hashToken(result.sessionToken)))
    expect(stored).toHaveLength(1)

    const audit = await listAudit(as(result.user), { action: 'users.login' })
    expect(audit.total).toBe(1)
    expect(audit.items[0]!.actorId).toBe(result.user.id)
  })

  it('fails every bad login identically, without revealing accounts by timing', async () => {
    await create('ann@example.com', 'admin')
    const old = await create('old@example.com', 'editor')
    await updateUser(system(), old.id, { active: false })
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
  })

  it('expires sessions and extends them when used (sliding expiry)', async () => {
    await create('ann@example.com', 'admin')
    const { sessionToken } = await signIn('ann@example.com')
    const id = hashToken(sessionToken)
    const setExpiry = (ms: number) =>
      test.db.update(tables.sessions).set({ expiresAt: new Date(Date.now() + ms) }).where(eq(tables.sessions.id, id))

    await setExpiry(13 * DAY + 60 * 60 * 1000) // used within the last day: no write
    expect(await resolveSession(anonymous(), sessionToken)).toMatchObject({ renewed: false })

    await setExpiry(2 * DAY) // idle for 12 days: extended to a full TTL
    const renewed = await resolveSession(anonymous(), sessionToken)
    expect(renewed?.renewed).toBe(true)
    expect(renewed!.expiresAt.getTime()).toBeGreaterThan(Date.now() + SESSION_TTL_MS - 60_000)

    await setExpiry(-1000)
    expect(await resolveSession(anonymous(), sessionToken)).toBeNull()
    expect(await test.db.select().from(tables.sessions).where(eq(tables.sessions.id, id))).toHaveLength(0)

    for (const token of ['', 'garbage', 'vss_unknown', `vsl_${sessionToken.slice(4)}`]) {
      expect(await resolveSession(anonymous(), token)).toBeNull()
    }
  })

  it('logs out idempotently and audits once', async () => {
    await create('ann@example.com', 'admin')
    const { sessionToken } = await signIn('ann@example.com')
    await logout(anonymous(), sessionToken)
    await logout(anonymous(), sessionToken)
    expect(await resolveSession(anonymous(), sessionToken)).toBeNull()
    const audit = await listAudit(system(), { action: 'users.logout' })
    expect(audit.total).toBe(1)
    expect(audit.items[0]!.actorName).toBe('ann@example.com')
  })

  it('ends the sessions of a deactivated user', async () => {
    await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    const { sessionToken } = await signIn('ed@example.com')
    await updateUser(system(), ed.id, { active: false })
    expect(await resolveSession(anonymous(), sessionToken)).toBeNull()
  })

  it('never removes the last active admin and blocks self-lockout', async () => {
    const ann = await create('ann@example.com', 'admin')
    await expectCode(updateUser(system(), ann.id, { role: 'editor' }), 'CONFLICT')
    await expectCode(updateUser(system(), ann.id, { active: false }), 'CONFLICT')

    await create('bob@example.com', 'admin')
    await expectCode(updateUser(as(ann), ann.id, { role: 'editor' }), 'CONFLICT')
    await expectCode(updateUser(as(ann), ann.id.toUpperCase(), { active: false }), 'CONFLICT')
    expect((await updateUser(as(ann), ann.id, { name: 'Ann' })).name).toBe('Ann')
  })

  it('keeps one admin when two are demoted at the same moment', async () => {
    const admins = [await create('ann@example.com', 'admin'), await create('bob@example.com', 'admin')]
    const results = await Promise.allSettled(admins.map(admin => updateUser(system(), admin.id, { role: 'editor' })))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ code: 'CONFLICT' })
    const [left] = await test.db.select({ n: sql<number>`count(*)::int` }).from(tables.users)
      .where(sql`role = 'admin' and active`)
    expect(left!.n).toBe(1)
  })

  it('enforces the createUser rules', async () => {
    await create('ann@example.com', 'admin')
    await expectCode(createUser(system(), { email: 'ANN@example.com', name: 'Again', role: 'editor' }), 'CONFLICT')
    await expectCode(createUser(system(), { email: 'bot@example.com', name: 'Bot', role: 'ai', password: PASSWORD }), 'VALIDATION')
    await expectCode(createUser(system(), { email: 'x@example.com', name: 'X', role: 'editor', password: 'short' }), 'VALIDATION')
    await expectCode(createUser(system(), { email: 'x@example.com', name: '   ', role: 'editor' }), 'VALIDATION')

    const ed = await create('ed@example.com', 'editor')
    await expectCode(createUser(as(ed), { email: 'y@example.com', name: 'Y', role: 'admin' }), 'FORBIDDEN')
    await expectCode(createUser(anonymous(), { email: 'y@example.com', name: 'Y', role: 'admin' }), 'UNAUTHORIZED')

    const [row] = await test.db.select().from(tables.users).where(eq(tables.users.email, 'ann@example.com'))
    expect(await verifyPassword(PASSWORD, row!.passwordHash!)).toBe(true)
    const audit = await listAudit(system(), { action: 'users.manage' })
    expect(JSON.stringify(audit.items)).not.toContain(PASSWORD)
  })

  it('clears sessions and password when becoming ai, revokes mcp tokens when leaving it', async () => {
    await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    const { sessionToken } = await signIn('ed@example.com')

    await updateUser(system(), ed.id, { role: 'ai' })
    expect(await resolveSession(anonymous(), sessionToken)).toBeNull()
    const [row] = await test.db.select().from(tables.users).where(eq(tables.users.id, ed.id))
    expect(row!.passwordHash).toBeNull()

    const token = await createApiToken(system(), { name: 'claude', scope: 'mcp', userId: ed.id })
    await updateUser(system(), ed.id, { role: 'editor' })
    expect(await resolveApiToken(anonymous(), token.raw, 'mcp')).toBeNull()
  })

  it('changes your own password and re-issues your session', async () => {
    const ann = await create('ann@example.com', 'admin')
    const first = await signIn('ann@example.com')
    const second = await signIn('ann@example.com')
    const newPassword = 'another long password'

    await expectCode(changePassword(as(ann), { currentPassword: 'wrong', newPassword }), 'VALIDATION')
    await expectCode(changePassword(as(ann), { newPassword }), 'VALIDATION')

    const issued = await changePassword(as(ann), { currentPassword: PASSWORD, newPassword })
    expect(issued?.token).toMatch(/^vss_/)
    expect(await resolveSession(anonymous(), first.sessionToken)).toBeNull()
    expect(await resolveSession(anonymous(), second.sessionToken)).toBeNull()
    expect(await resolveSession(anonymous(), issued!.token)).not.toBeNull()
    await expectCode(signIn('ann@example.com'), 'UNAUTHORIZED')
    await signIn('ann@example.com', newPassword)

    // A differently-cased own id is still "self": the current password is still required.
    await expectCode(changePassword(as(ann), { userId: ann.id.toUpperCase(), newPassword: 'third long password' }), 'VALIDATION')
  })

  it('lets admins set another user\'s password', async () => {
    const ann = await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    const { sessionToken } = await signIn('ed@example.com')

    await expectCode(changePassword(as(ed), { userId: ann.id, newPassword: 'an editor attempt' }), 'FORBIDDEN')
    expect(await changePassword(as(ann), { userId: ed.id, newPassword: 'set by the admin' })).toBeNull()
    expect(await resolveSession(anonymous(), sessionToken)).toBeNull()
  })

  it('creates, scopes, expires and revokes API tokens', async () => {
    const ann = await create('ann@example.com', 'admin')
    const bot = await create('bot@example.com', 'ai', false)

    const read = await createApiToken(as(ann), { name: 'site build', scope: 'read' })
    expect(read.token.prefix).toBe(read.raw.slice(0, 10))
    expect(read.token.userId).toBe(ann.id)
    expect(await resolveApiToken(anonymous(), read.raw, 'read')).toMatchObject({ id: ann.id })
    expect(await resolveApiToken(anonymous(), read.raw, 'mcp')).toBeNull()

    // AI never gets a human's permissions.
    await expectCode(createApiToken(as(ann), { name: 'mcp', scope: 'mcp' }), 'VALIDATION')
    const mcp = await createApiToken(as(ann), { name: 'claude', scope: 'mcp', userId: bot.id })
    expect(await resolveApiToken(anonymous(), mcp.raw, 'mcp')).toMatchObject({ role: 'ai' })

    const past = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    await expectCode(createApiToken(as(ann), { name: 'old', scope: 'read', expiresAt: past }), 'VALIDATION')
    const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const expiring = await createApiToken(as(ann), { name: 'soon', scope: 'read', expiresAt: soon })
    await test.db.update(tables.apiTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tables.apiTokens.id, expiring.token.id))
    expect(await resolveApiToken(anonymous(), expiring.raw, 'read')).toBeNull()

    const list = await listApiTokens(as(ann))
    expect(list.map(t => t.name)).toEqual(['soon', 'claude', 'site build'])
    expect(list[2]!.lastUsedAt).not.toBeNull()
    expect(JSON.stringify(list)).not.toContain('tokenHash')

    await revokeApiToken(as(ann), read.token.id)
    expect(await resolveApiToken(anonymous(), read.raw, 'read')).toBeNull()
    await expectCode(revokeApiToken(as(ann), read.token.id), 'NOT_FOUND')
    await expectCode(revokeApiToken(as(ann), 'not-a-uuid'), 'NOT_FOUND')
  })

  it('lists users and audit entries with filters, pagination and permissions', async () => {
    const ann = await create('ann@example.com', 'admin')
    const ed = await create('ed@example.com', 'editor')
    await create('eve@example.com', 'editor')

    // All three match case-insensitively; ordered by name (ann, ed, eve), page 2 holds ed.
    const users = await listUsers(as(ann), { search: '@EXAMPLE', perPage: 1, page: 2 })
    expect(users).toMatchObject({ total: 3, page: 2, perPage: 1, items: [{ email: 'ed@example.com' }] })
    expect(JSON.stringify(users)).not.toContain('passwordHash')
    // Wildcards in the search match literally.
    expect((await listUsers(as(ann), { search: '%' })).total).toBe(0)
    expect((await listUsers(as(ann), { role: 'editor' })).items.map(user => user.email)).toEqual(['ed@example.com', 'eve@example.com'])

    await expectCode(listAudit(as(ed), {}), 'FORBIDDEN')
    const audit = await listAudit(as(ann), { via: 'cli', search: 'eve' })
    expect(audit.total).toBe(1)
    expect(audit.items[0]).toMatchObject({ actorId: null, actorName: 'CLI' })
    const newestFirst = await listAudit(as(ann), {})
    const oldestFirst = await listAudit(as(ann), { order: 'asc' })
    expect(newestFirst.total).toBe(3)
    expect(newestFirst.items[0]!.id).toBe(oldestFirst.items[2]!.id)

    expect(await getCurrentUser(as(ann))).toMatchObject({ email: 'ann@example.com' })
    await expectCode(getCurrentUser(anonymous()), 'UNAUTHORIZED')
  })
})
