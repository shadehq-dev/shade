import { tables, type DbOrTx } from '../../../platform/db'
import { ChangePasswordInput, CreateApiTokenInput, CreateUserInput, LoginInput, UpdateUserInput, UserListQuery, type Actor, type ApiToken, type ApiTokenScope, type CreatedApiToken, type User } from '../shared/auth'
import type { Paginated } from '../../../platform/common'
import { and, asc, count, desc, eq, ilike, isNull, lt, lte, or } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { generateToken, getDummyHash, hashPassword, hashToken, verifyPassword } from './crypto'
import { conflict, notFound, parseInput, unauthorized, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { isUniqueViolation, likePattern, normalizeUuid, pageOf, toIso, toIsoOrNull } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server/audit'

/** How long a session lasts without activity. */
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14
/** Sessions are extended when less than this remains (sliding expiry, at most one write per day). */
export const SESSION_RENEW_THRESHOLD_MS = 1000 * 60 * 60 * 24 * 13
/** API tokens record `last_used_at` at most this often. */
const TOKEN_TOUCH_INTERVAL_MS = 60_000
/** The user agent header is client-controlled; store a bounded prefix. */
const MAX_USER_AGENT = 512

export interface RequestMeta {
  ip?: string | null
  userAgent?: string | null
}

export interface LoginResult {
  user: User
  /** Raw session token for the cookie. Only its SHA-256 is stored. */
  sessionToken: string
  expiresAt: Date
}

export interface ResolvedSession {
  actor: Actor
  expiresAt: Date
  /** True when the expiry was extended and the cookie should be re-sent. */
  renewed: boolean
}

/** A session opened on the caller's behalf (after `changePassword` revoked their sessions). */
export interface IssuedSession {
  /** Raw session token for the cookie. Only its SHA-256 is stored. */
  token: string
  expiresAt: Date
}

const invalidLogin = () => unauthorized('Invalid email or password')
const duplicateEmail = () => conflict('A user with this email already exists')

type UserRow = typeof tables.users.$inferSelect

/** Every user column except the password hash. */
const publicUserColumns = {
  id: tables.users.id,
  email: tables.users.email,
  name: tables.users.name,
  role: tables.users.role,
  active: tables.users.active,
  lastLoginAt: tables.users.lastLoginAt,
  createdAt: tables.users.createdAt,
  updatedAt: tables.users.updatedAt
}

/** Every API token column except the hash. */
const publicTokenColumns = {
  id: tables.apiTokens.id,
  userId: tables.apiTokens.userId,
  name: tables.apiTokens.name,
  prefix: tables.apiTokens.prefix,
  scope: tables.apiTokens.scope,
  lastUsedAt: tables.apiTokens.lastUsedAt,
  expiresAt: tables.apiTokens.expiresAt,
  createdAt: tables.apiTokens.createdAt
}

function toUser(row: Omit<UserRow, 'passwordHash'>): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    active: row.active,
    lastLoginAt: toIsoOrNull(row.lastLoginAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  }
}

function toApiToken(row: Omit<typeof tables.apiTokens.$inferSelect, 'tokenHash'>): ApiToken {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    prefix: row.prefix,
    scope: row.scope,
    lastUsedAt: toIsoOrNull(row.lastUsedAt),
    expiresAt: toIsoOrNull(row.expiresAt),
    createdAt: toIso(row.createdAt)
  }
}

const actorOf = (user: Pick<UserRow, 'id' | 'role' | 'name'>): Actor => ({ id: user.id, role: user.role, name: user.name })

function newSession(): IssuedSession {
  return { token: generateToken('vss'), expiresAt: new Date(Date.now() + SESSION_TTL_MS) }
}

/** Stores a session by its token hash, with the client's IP and (truncated) user agent. */
async function insertSession(tx: DbOrTx, userId: string, session: IssuedSession, meta: RequestMeta): Promise<void> {
  await tx.insert(tables.sessions).values({
    id: hashToken(session.token),
    userId,
    expiresAt: session.expiresAt,
    ip: meta.ip ?? null,
    userAgent: meta.userAgent?.slice(0, MAX_USER_AGENT) ?? null
  })
}

/**
 * Authenticates with email + password and opens a session.
 *
 * - No permission check (anonymous by definition); `ctx.actor` is ignored.
 * - Missing user, inactive, no password hash, ai role or wrong password: UNAUTHORIZED
 *   "Invalid email or password", identical in every case. The password is always verified (against a dummy
 *   hash when the user is missing), so timing does not reveal which emails have accounts.
 * - Stores the session by its token hash, sets `last_login_at`, deletes the user's expired sessions and audits
 *   `users.login` with the user as actor — all in one transaction.
 * - Rate limiting is the API route's concern, not this service's.
 */
export async function login(ctx: ServiceContext, input: LoginInput, meta: RequestMeta): Promise<LoginResult> {
  const { email, password } = parseInput(LoginInput, input)
  const [user] = await ctx.db.select().from(tables.users).where(eq(tables.users.email, email))
  const ok = await verifyPassword(password, user?.passwordHash ?? await getDummyHash())
  if (!user || !ok || !user.passwordHash || !user.active || user.role === 'ai') throw invalidLogin()

  const session = newSession()
  const actor = actorOf(user)
  return ctx.db.transaction(async (tx) => {
    await tx.delete(tables.sessions).where(and(eq(tables.sessions.userId, user.id), lte(tables.sessions.expiresAt, new Date())))
    await insertSession(tx, user.id, session, meta)
    const [updated] = await tx.update(tables.users)
      .set({ lastLoginAt: new Date(), updatedAt: user.updatedAt }) // signing in is not an edit of the user
      .where(eq(tables.users.id, user.id))
      .returning(publicUserColumns)
    await recordAudit(tx, { actor, via: ctx.via }, {
      action: 'users.login',
      targetType: 'user',
      targetId: user.id,
      summary: 'Signed in',
      meta: { ip: meta.ip ?? null }
    })
    return { user: toUser(updated!), sessionToken: session.token, expiresAt: session.expiresAt }
  })
}

/**
 * Ends a session. Deletes the row whose id is `hashToken(sessionToken)`.
 * Idempotent: an unknown token is not an error. Audits `users.logout` (actor = the session's user) when a row
 * was deleted.
 */
export async function logout(ctx: ServiceContext, sessionToken: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(tables.sessions)
      .where(eq(tables.sessions.id, hashToken(sessionToken)))
      .returning({ userId: tables.sessions.userId })
    if (!deleted) return
    const [user] = await tx.select().from(tables.users).where(eq(tables.users.id, deleted.userId))
    await recordAudit(tx, { actor: user ? actorOf(user) : ctx.actor, via: ctx.via }, {
      action: 'users.logout',
      targetType: 'user',
      targetId: deleted.userId,
      summary: 'Signed out'
    })
  })
}

/**
 * Turns a session cookie value into an actor.
 *
 * - Returns `null` (never throws for a bad token) when the token is unknown, expired, or its user is inactive
 *   or an ai user. Deletes the session row when it is expired.
 * - Sliding expiry: when less than SESSION_RENEW_THRESHOLD_MS remains, pushes `expires_at` to
 *   now + SESSION_TTL_MS and returns `renewed: true`.
 * - No audit entry (this runs on every request).
 */
export async function resolveSession(ctx: ServiceContext, sessionToken: string): Promise<ResolvedSession | null> {
  if (!sessionToken.startsWith('vss_')) return null
  const id = hashToken(sessionToken)
  const [row] = await ctx.db
    .select({
      expiresAt: tables.sessions.expiresAt,
      user: { id: tables.users.id, role: tables.users.role, name: tables.users.name, active: tables.users.active }
    })
    .from(tables.sessions)
    .innerJoin(tables.users, eq(tables.users.id, tables.sessions.userId))
    .where(eq(tables.sessions.id, id))
  if (!row) return null

  const now = Date.now()
  if (row.expiresAt.getTime() <= now) {
    await ctx.db.delete(tables.sessions).where(eq(tables.sessions.id, id))
    return null
  }
  if (!row.user.active || row.user.role === 'ai') return null

  const resolved: ResolvedSession = { actor: actorOf(row.user), expiresAt: row.expiresAt, renewed: false }
  if (row.expiresAt.getTime() - now < SESSION_RENEW_THRESHOLD_MS) {
    resolved.expiresAt = new Date(now + SESSION_TTL_MS)
    resolved.renewed = true
    await ctx.db.update(tables.sessions).set({ expiresAt: resolved.expiresAt }).where(eq(tables.sessions.id, id))
  }
  return resolved
}

/**
 * Turns a `Authorization: Bearer <token>` value into an actor.
 *
 * - Returns `null` when the token is unknown, expired, its user is inactive, or its scope ≠ `requiredScope`.
 * - `mcp` tokens only resolve when the owning user has role `ai` (defence in depth; `createApiToken` enforces it too).
 * - Updates `last_used_at` at most once per minute per token, to avoid write amplification.
 * - No audit entry.
 */
export async function resolveApiToken(
  ctx: ServiceContext,
  rawToken: string,
  requiredScope: ApiTokenScope
): Promise<Actor | null> {
  if (!rawToken.startsWith('vsl_')) return null
  const [row] = await ctx.db
    .select({
      id: tables.apiTokens.id,
      scope: tables.apiTokens.scope,
      expiresAt: tables.apiTokens.expiresAt,
      user: { id: tables.users.id, role: tables.users.role, name: tables.users.name, active: tables.users.active }
    })
    .from(tables.apiTokens)
    .innerJoin(tables.users, eq(tables.users.id, tables.apiTokens.userId))
    .where(eq(tables.apiTokens.tokenHash, hashToken(rawToken)))
  if (!row) return null
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null
  if (!row.user.active || row.scope !== requiredScope) return null
  if (row.scope === 'mcp' && row.user.role !== 'ai') return null

  await ctx.db.update(tables.apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(and(
      eq(tables.apiTokens.id, row.id),
      or(isNull(tables.apiTokens.lastUsedAt), lt(tables.apiTokens.lastUsedAt, new Date(Date.now() - TOKEN_TOUCH_INTERVAL_MS)))
    ))
  return actorOf(row.user)
}

/**
 * Returns the signed-in user's own record (for `/api/auth/me` and the account page).
 * - Requires an actor (UNAUTHORIZED otherwise); no action permission needed — everyone may read themselves.
 * - NOT_FOUND if the user row disappeared.
 */
export async function getCurrentUser(ctx: ServiceContext): Promise<User> {
  if (!ctx.actor) throw unauthorized()
  const id = normalizeUuid(ctx.actor.id)
  const [user] = id ? await ctx.db.select(publicUserColumns).from(tables.users).where(eq(tables.users.id, id)) : []
  if (!user) throw notFound('User not found')
  return toUser(user)
}

/**
 * Lists users.
 * - Permission: `users.read`.
 * - `search` matches name or email (ILIKE, wildcards escaped); `role` keeps one role. Order: name asc. Paginated.
 * - Never selects `password_hash`.
 */
export async function listUsers(ctx: ServiceContext, query: z.input<typeof UserListQuery>): Promise<Paginated<User>> {
  assertCan(ctx.actor, 'users.read')
  const parsed = parseInput(UserListQuery, query)
  const where = and(
    parsed.search
      ? or(ilike(tables.users.name, likePattern(parsed.search)), ilike(tables.users.email, likePattern(parsed.search)))
      : undefined,
    parsed.role ? eq(tables.users.role, parsed.role) : undefined
  )
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select(publicUserColumns).from(tables.users).where(where)
      .orderBy(asc(tables.users.name), asc(tables.users.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(tables.users).where(where)
  ])
  return { items: rows.map(toUser), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Creates a user.
 * - Permission: `users.manage`.
 * - Validated with `CreateUserInput` (email trimmed and lowercased). CONFLICT when the email exists.
 * - `ai` users must not have a password (VALIDATION); others without a password cannot log in until an admin
 *   sets one via `changePassword`.
 * - Audits `users.manage` "Created user <email> (<role>)". Never puts the password in meta.
 */
export async function createUser(ctx: ServiceContext, input: CreateUserInput): Promise<User> {
  assertCan(ctx.actor, 'users.manage')
  const { email, name, role, password } = parseInput(CreateUserInput, input)
  if (role === 'ai' && password !== undefined) {
    throw validation('Invalid input', [{ path: 'password', message: 'AI users cannot have a password' }])
  }
  const passwordHash = password === undefined ? null : await hashPassword(password)

  try {
    return await ctx.db.transaction(async (tx) => {
      const [created] = await tx.insert(tables.users).values({ email, name, role, passwordHash }).returning(publicUserColumns)
      await recordAudit(tx, ctx, {
        action: 'users.manage',
        targetType: 'user',
        targetId: created!.id,
        summary: `Created user ${email} (${role})`,
        meta: { email, role, hasPassword: passwordHash !== null }
      })
      return toUser(created!)
    })
  } catch (error) {
    if (isUniqueViolation(error, 'users_email_unique')) throw duplicateEmail()
    throw error
  }
}

/**
 * Updates a user's email, name, role or active flag.
 * - Permission: `users.manage`. NOT_FOUND for unknown id. CONFLICT on duplicate email.
 * - **Never removes the last admin**: when the change demotes or deactivates an active admin, every active
 *   admin row is locked (SELECT … FOR UPDATE, in id order so concurrent calls cannot deadlock) and the others are
 *   counted; none left → CONFLICT "At least one active admin is required".
 * - An actor may not deactivate or change the role of their own account (CONFLICT) — prevents lockout.
 * - Deactivating deletes the user's sessions; becoming `ai` also deletes sessions and clears the password hash;
 *   leaving `ai` revokes their `mcp` tokens.
 * - Audits `users.manage` with before/after of changed fields in meta. No change → no write, no audit.
 */
export async function updateUser(ctx: ServiceContext, id: string, input: UpdateUserInput): Promise<User> {
  assertCan(ctx.actor, 'users.manage')
  const actor = ctx.actor
  const changes = parseInput(UpdateUserInput, input)
  const userId = normalizeUuid(id)
  if (!userId) throw notFound('User not found')

  try {
    return await ctx.db.transaction(async (tx) => {
      // Lock the active admins first (stable order), then the target: concurrent demotions serialise.
      const activeAdmins = changes.role !== undefined || changes.active !== undefined
        ? await tx.select({ id: tables.users.id }).from(tables.users)
            .where(and(eq(tables.users.role, 'admin'), eq(tables.users.active, true)))
            .orderBy(asc(tables.users.id))
            .for('update')
        : []
      const [before] = await tx.select().from(tables.users).where(eq(tables.users.id, userId)).for('update')
      if (!before) throw notFound('User not found')

      const after = {
        email: changes.email ?? before.email,
        name: changes.name ?? before.name,
        role: changes.role ?? before.role,
        active: changes.active ?? before.active
      }
      const diff: Record<string, { from: unknown, to: unknown }> = {}
      for (const key of ['email', 'name', 'role', 'active'] as const) {
        if (after[key] !== before[key]) diff[key] = { from: before[key], to: after[key] }
      }
      if (Object.keys(diff).length === 0) return toUser(before)

      const deactivated = before.active && !after.active
      if (actor.id === userId && (deactivated || after.role !== before.role)) {
        throw conflict('You cannot deactivate or change the role of your own account')
      }
      const wasActiveAdmin = before.role === 'admin' && before.active
      const isActiveAdmin = after.role === 'admin' && after.active
      if (wasActiveAdmin && !isActiveAdmin && !activeAdmins.some(admin => admin.id !== userId)) {
        throw conflict('At least one active admin is required')
      }

      const becameAi = after.role === 'ai' && before.role !== 'ai'
      if (deactivated || becameAi) await tx.delete(tables.sessions).where(eq(tables.sessions.userId, userId))
      if (before.role === 'ai' && after.role !== 'ai') {
        await tx.delete(tables.apiTokens).where(and(eq(tables.apiTokens.userId, userId), eq(tables.apiTokens.scope, 'mcp')))
      }

      const [updated] = await tx.update(tables.users)
        .set({ ...after, ...(becameAi ? { passwordHash: null } : {}) })
        .where(eq(tables.users.id, userId))
        .returning(publicUserColumns)
      await recordAudit(tx, ctx, {
        action: 'users.manage',
        targetType: 'user',
        targetId: userId,
        summary: `Updated user ${updated!.email}`,
        meta: { changes: diff }
      })
      return toUser(updated!)
    })
  } catch (error) {
    if (isUniqueViolation(error, 'users_email_unique')) throw duplicateEmail()
    throw error
  }
}

/**
 * Changes a password.
 * - Own password (`userId` omitted or equal to the actor): requires a correct `currentPassword`
 *   (VALIDATION on `currentPassword` otherwise). No action permission needed.
 * - Another user's password: permission `users.manage`; `currentPassword` not required.
 * - Target must not be an ai user (VALIDATION).
 * - Stores the new hash, deletes all of the target's sessions and audits `users.password` without secrets.
 * - When the caller changed their own password, a fresh session is opened for them in the same transaction and
 *   returned so the route can re-issue the cookie; `null` otherwise.
 */
export async function changePassword(
  ctx: ServiceContext,
  input: ChangePasswordInput,
  meta: RequestMeta = {}
): Promise<IssuedSession | null> {
  if (!ctx.actor) throw unauthorized()
  const actor = ctx.actor
  const { currentPassword, newPassword, userId } = parseInput(ChangePasswordInput, input)
  // A differently-cased own id must still count as "self".
  const targetId = userId ? userId.toLowerCase() : actor.id
  const self = targetId === actor.id
  if (!self) assertCan(actor, 'users.manage')
  const passwordHash = await hashPassword(newPassword)

  return ctx.db.transaction(async (tx) => {
    const [user] = await tx.select().from(tables.users).where(eq(tables.users.id, targetId)).for('update')
    if (!user) throw notFound('User not found')
    if (user.role === 'ai') throw validation('AI users cannot have a password')
    if (self) {
      const correct = !!currentPassword && !!user.passwordHash && await verifyPassword(currentPassword, user.passwordHash)
      if (!correct) throw validation('Invalid input', [{ path: 'currentPassword', message: 'Current password is incorrect' }])
    }

    await tx.update(tables.users).set({ passwordHash }).where(eq(tables.users.id, targetId))
    await tx.delete(tables.sessions).where(eq(tables.sessions.userId, targetId))
    let issued: IssuedSession | null = null
    if (self) {
      issued = newSession()
      await insertSession(tx, targetId, issued, meta)
    }
    await recordAudit(tx, ctx, {
      action: 'users.password',
      targetType: 'user',
      targetId,
      summary: self ? 'Changed own password' : `Set password of ${user.email}`
    })
    return issued
  })
}

/**
 * Lists API tokens (never hashes).
 * - Permission: `tokens.read`. Admins see all tokens; order by created_at desc.
 */
export async function listApiTokens(ctx: ServiceContext): Promise<ApiToken[]> {
  assertCan(ctx.actor, 'tokens.read')
  const rows = await ctx.db.select(publicTokenColumns).from(tables.apiTokens)
    .orderBy(desc(tables.apiTokens.createdAt), asc(tables.apiTokens.id))
  return rows.map(toApiToken)
}

/**
 * Creates an API token and returns the raw value **once**.
 * - Permission: `tokens.manage`. Validated with `CreateApiTokenInput`.
 * - `userId` defaults to the actor. NOT_FOUND if the user does not exist; VALIDATION if inactive.
 * - `mcp` scope requires the target user to have role `ai` (VALIDATION otherwise) — AI never
 *   gets a human's permissions.
 * - `expiresAt` must be in the future when set.
 * - raw = `generateToken('vsl')`; stores `hashToken(raw)` and `prefix = raw.slice(0, 10)`.
 * - Audits `tokens.manage` "Created <scope> token <name> for <user>".
 */
export async function createApiToken(ctx: ServiceContext, input: z.input<typeof CreateApiTokenInput>): Promise<CreatedApiToken> {
  assertCan(ctx.actor, 'tokens.manage')
  const { name, scope, userId, expiresAt } = parseInput(CreateApiTokenInput, input)
  // The CLI's system actor has no row: its id is a valid uuid that finds nothing (NOT_FOUND).
  const ownerId = userId ? userId.toLowerCase() : normalizeUuid(ctx.actor.id)
  const expires = expiresAt === null ? null : new Date(expiresAt)
  if (expires && expires.getTime() <= Date.now()) {
    throw validation('Invalid input', [{ path: 'expiresAt', message: 'Must be in the future' }])
  }
  const raw = generateToken('vsl')

  return ctx.db.transaction(async (tx) => {
    const [owner] = ownerId ? await tx.select().from(tables.users).where(eq(tables.users.id, ownerId)) : []
    if (!owner) throw notFound('User not found')
    if (!owner.active) throw validation('Invalid input', [{ path: 'userId', message: 'User is inactive' }])
    if (scope === 'mcp' && owner.role !== 'ai') {
      throw validation('Invalid input', [{ path: 'scope', message: 'MCP tokens must belong to an AI user' }])
    }
    const [created] = await tx.insert(tables.apiTokens)
      .values({ userId: owner.id, name, scope, tokenHash: hashToken(raw), prefix: raw.slice(0, 10), expiresAt: expires })
      .returning(publicTokenColumns)
    await recordAudit(tx, ctx, {
      action: 'tokens.manage',
      targetType: 'api_token',
      targetId: created!.id,
      summary: `Created ${scope} token ${name} for ${owner.email}`,
      meta: { userId: owner.id, scope, prefix: created!.prefix, expiresAt }
    })
    return { token: toApiToken(created!), raw }
  })
}

/**
 * Revokes (deletes) an API token.
 * - Permission: `tokens.manage`. NOT_FOUND for unknown id.
 * - Audits `tokens.manage` "Revoked token <name>".
 */
export async function revokeApiToken(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'tokens.manage')
  const tokenId = normalizeUuid(id)
  if (!tokenId) throw notFound('Token not found')
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(tables.apiTokens).where(eq(tables.apiTokens.id, tokenId)).returning(publicTokenColumns)
    if (!deleted) throw notFound('Token not found')
    await recordAudit(tx, ctx, {
      action: 'tokens.manage',
      targetType: 'api_token',
      targetId: deleted.id,
      summary: `Revoked token ${deleted.name}`,
      meta: { userId: deleted.userId, scope: deleted.scope, prefix: deleted.prefix }
    })
  })
}
