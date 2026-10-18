import type { DbOrTx } from '../../../platform/db'
import { AdminLocale, ChangePasswordInput, UpdateOwnProfileInput, CreateApiTokenInput, SetOwnLocaleInput, CreateUserInput, LoginInput, PasswordConfirmInput, TwoFactorCodeInput, UpdateUserInput, UserListQuery, type Actor, type ApiToken, type ApiTokenScope, type CreatedApiToken, type LoginResponse, type TwoFactorSetup, type User } from '../shared/auth'
import type { Paginated } from '../../../platform/common'
import { APIError } from 'better-auth/api'
import { and, asc, count, desc, eq, ilike, isNull, lt, or } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import type { EditorAuth } from './auth'
import { generateToken, hashPassword, hashToken } from './crypto'
import { conflict, notFound, parseInput, unauthorized, validation } from '../../../platform/errors'
import { assertCan, customRoleOf, listActions } from '../../../platform/permissions'
import { isUniqueViolation, likePattern, normalizeUuid, pageOf, toIso, toIsoOrNull } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server'
import { isEmailConfigured } from '../../email/server'
import { sendInvitation } from './password-links'
import { credential, setPasswordOf } from './passwords'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data'
import { apiTokens, authAccounts, authSessions, authTwoFactors } from './users.sql'
import { customRoles, users as usersTable } from '../../../platform/identity/identity.sql'

/** API tokens record `last_used_at` at most this often. */
const TOKEN_TOUCH_INTERVAL_MS = 60_000

/** The result of a Better Auth call made for a request, with the headers (cookies) the response must carry. */
export interface AuthResult<T> {
  value: T
  /** Response headers from Better Auth, e.g. `set-cookie` with the session cookie. */
  headers: Headers
}

const invalidLogin = () => unauthorized('Invalid email or password')
const duplicateEmail = () => conflict('A user with this email already exists')

type UserRow = typeof usersTable.$inferSelect

/** The columns of a user the API returns. */
const publicUserColumns = {
  id: usersTable.id,
  email: usersTable.email,
  name: usersTable.name,
  role: usersTable.role,
  customRole: usersTable.customRole,
  active: usersTable.active,
  twoFactorEnabled: usersTable.twoFactorEnabled,
  lastLoginAt: usersTable.lastLoginAt,
  locale: usersTable.locale,
  createdAt: usersTable.createdAt,
  updatedAt: usersTable.updatedAt
}

/** Every API token column except the hash. */
const publicTokenColumns = {
  id: apiTokens.id,
  userId: apiTokens.userId,
  name: apiTokens.name,
  prefix: apiTokens.prefix,
  scope: apiTokens.scope,
  grants: apiTokens.grants,
  lastUsedAt: apiTokens.lastUsedAt,
  expiresAt: apiTokens.expiresAt,
  createdAt: apiTokens.createdAt
}

function toUser(row: Pick<UserRow, keyof typeof publicUserColumns>): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    // The role's name and actions from the roles the API loaded (decision 0036).
    customRole: row.customRole && row.role === 'editor' ? customRoleOf(row.customRole) ?? { key: row.customRole, name: row.customRole, actions: [] } : null,
    active: row.active,
    twoFactorEnabled: row.twoFactorEnabled,
    lastLoginAt: toIsoOrNull(row.lastLoginAt),
    locale: AdminLocale.safeParse(row.locale).data ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  }
}

function toApiToken(row: Omit<typeof apiTokens.$inferSelect, 'tokenHash'>): ApiToken {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    prefix: row.prefix,
    scope: row.scope,
    grants: row.grants ?? {},
    lastUsedAt: toIsoOrNull(row.lastUsedAt),
    expiresAt: toIsoOrNull(row.expiresAt),
    createdAt: toIso(row.createdAt)
  }
}

/** The actor a user acts as: their role, and their custom role when they are an editor (decision 0036). */
export const actorOf = (user: Pick<UserRow, 'id' | 'role' | 'name'> & { customRole?: string | null }): Actor =>
  ({ id: user.id, role: user.role, name: user.name, ...(user.role === 'editor' && user.customRole ? { customRole: user.customRole } : {}) })

/** A custom role may be given to editors only, and must exist (decision 0036). */
async function checkCustomRole(db: DbOrTx, role: string, key: string): Promise<void> {
  if (role !== 'editor') throw validation('Invalid input', [{ path: 'customRole', message: 'Only editors can have a custom role' }])
  const [found] = await db.select({ key: customRoles.key }).from(customRoles).where(eq(customRoles.key, key))
  if (!found) throw validation('Invalid input', [{ path: 'customRole', message: 'This role does not exist' }])
}

/** The password sign-in account of a user (Better Auth's `credential` provider). */

/** The API shape of a user, read again after Better Auth changed it. */
async function loadUser(ctx: ServiceContext, userId: string): Promise<User> {
  const [row] = await ctx.db.select(publicUserColumns).from(usersTable).where(eq(usersTable.id, userId))
  if (!row) throw notFound('User not found')
  return toUser(row)
}

/**
 * Signs an editor in with email + password (Better Auth).
 *
 * - No permission check (anonymous by definition); `ctx.actor` is ignored.
 * - Missing user, wrong password, inactive user, ai user, no password: UNAUTHORIZED "Invalid email or password",
 *   identical in every case. Better Auth hashes the password even for unknown emails, so timing does not reveal
 *   which emails have accounts; inactive and ai users are refused only after the password check (auth.ts).
 * - Editors with two-factor get `twoFactorRequired` and a short-lived cookie for `verifyTwoFactor`; no session yet.
 * - New sessions set `last_login_at` and are audited as `users.login` (auth.ts); every refusal is audited as
 *   `users.login-failed`, with the email address tried and the IP hashed (`request.ip`, decision 0054).
 * - `headers`: the request's headers (IP and user agent are stored with the session). Returns the cookies to set.
 */
export async function signIn(ctx: ServiceContext, auth: EditorAuth, input: LoginInput, headers: Headers, request: { ip?: string | null } = {}): Promise<AuthResult<LoginResponse>> {
  const { email, password } = parseInput(LoginInput, input)
  let result
  try {
    result = await auth.api.signInEmail({ body: { email, password, rememberMe: true }, headers, returnHeaders: true })
  } catch (error) {
    if (error instanceof APIError) {
      await signInFailed(ctx, { email, method: 'password', ip: request.ip })
      throw invalidLogin()
    }
    throw error
  }
  const response = result.response as { twoFactorRedirect?: boolean, user?: { id: string } }
  if (response.twoFactorRedirect) return { value: { twoFactorRequired: true }, headers: result.headers }
  return { value: { twoFactorRequired: false, user: await loadUser(ctx, response.user!.id) }, headers: result.headers }
}

/**
 * Second sign-in step for editors with two-factor: a code from their app (or a backup code, each usable once).
 * Needs the cookie `signIn` set. A wrong or expired code: UNAUTHORIZED "Invalid code" (repeated failures lock the
 * step for a while, Better Auth). A wrong code is audited as `users.login-failed` (without an email address: the
 * step does not know it). Returns the user and the session cookie.
 */
export async function verifyTwoFactor(ctx: ServiceContext, auth: EditorAuth, input: TwoFactorCodeInput, headers: Headers, request: { ip?: string | null } = {}): Promise<AuthResult<User>> {
  const { code, backup, trustDevice } = parseInput(TwoFactorCodeInput, input)
  let result
  try {
    result = backup
      ? await auth.api.verifyBackupCode({ body: { code, trustDevice }, headers, returnHeaders: true })
      : await auth.api.verifyTOTP({ body: { code, trustDevice }, headers, returnHeaders: true })
  } catch (error) {
    if (error instanceof APIError) {
      await signInFailed(ctx, { email: null, method: backup ? 'backup-code' : 'two-factor', ip: request.ip })
      throw unauthorized('Invalid code')
    }
    throw error
  }
  const userId = (result.response as { user?: { id: string } }).user?.id
  if (!userId) throw unauthorized('Invalid code')
  return { value: await loadUser(ctx, userId), headers: result.headers }
}

/**
 * Audits a refused sign-in (decision 0054): the address tried (lowercase) and the IP as a keyed hash, like a successful
 * sign-in's. Kept for the audit log's period; the alert rules count them.
 */
async function signInFailed(ctx: ServiceContext, attempt: { email: string | null, method: string, ip?: string | null }): Promise<void> {
  await recordAudit(ctx.db, { actor: null, via: 'admin' }, {
    action: 'users.login-failed',
    targetType: 'user',
    summary: attempt.method === 'password' ? 'Failed sign-in' : 'Failed sign-in code',
    meta: { email: attempt.email?.trim().toLowerCase() ?? null, ipHash: attempt.ip && ctx.vault ? ctx.vault.hash(attempt.ip) : null, method: attempt.method }
  })
}

/** A wrong password is a field error; anything else (no or stale session) means signing in again. */
const passwordError = (error: APIError) => (error.body as { code?: string } | undefined)?.code === 'INVALID_PASSWORD'
  ? validation('Invalid input', [{ path: 'password', message: 'Password is incorrect' }])
  : unauthorized()

/**
 * Starts two-factor for the signed-in editor, confirmed with their password: returns the `otpauth://` link (shown as
 * a QR code) and backup codes. Two-factor is on only after `confirmTwoFactor` with a code from the app.
 */
export async function startTwoFactor(ctx: ServiceContext, auth: EditorAuth, input: PasswordConfirmInput, headers: Headers): Promise<TwoFactorSetup> {
  if (!ctx.actor) throw unauthorized()
  const { password } = parseInput(PasswordConfirmInput, input)
  try {
    const setup = await auth.api.enableTwoFactor({ body: { password }, headers })
    if (setup.method !== 'totp') throw new Error('Expected an authenticator app setup')
    return { totpURI: setup.totpURI, backupCodes: setup.backupCodes }
  } catch (error) {
    if (error instanceof APIError) throw passwordError(error)
    throw error
  }
}

/** Turns two-factor on with the first code from the app. Audits `users.security`. */
export async function confirmTwoFactor(ctx: ServiceContext, auth: EditorAuth, input: TwoFactorCodeInput, headers: Headers): Promise<AuthResult<User>> {
  if (!ctx.actor) throw unauthorized()
  const actor = ctx.actor
  const { code } = parseInput(TwoFactorCodeInput, input)
  let result
  try {
    result = await auth.api.verifyTOTP({ body: { code }, headers, returnHeaders: true })
  } catch (error) {
    if (error instanceof APIError) throw validation('Invalid input', [{ path: 'code', message: 'Invalid code' }])
    throw error
  }
  await recordAudit(ctx.db, ctx, { action: 'users.security', targetType: 'user', targetId: actor.id, summary: 'Turned on two-factor' })
  return { value: await loadUser(ctx, actor.id), headers: result.headers }
}

/** Turns two-factor off for the signed-in editor, confirmed with their password. Audits `users.security`. */
export async function disableTwoFactor(ctx: ServiceContext, auth: EditorAuth, input: PasswordConfirmInput, headers: Headers): Promise<User> {
  if (!ctx.actor) throw unauthorized()
  const actor = ctx.actor
  const { password } = parseInput(PasswordConfirmInput, input)
  try {
    await auth.api.disableTwoFactor({ body: { password }, headers })
  } catch (error) {
    if (error instanceof APIError) throw passwordError(error)
    throw error
  }
  await recordAudit(ctx.db, ctx, { action: 'users.security', targetType: 'user', targetId: actor.id, summary: 'Turned off two-factor' })
  return loadUser(ctx, actor.id)
}

/**
 * Removes another editor's two-factor (lost phone, no backup codes left). Permission `users.manage`; they sign in
 * with their password next time and can set it up again. Not for one's own account (CONFLICT: that is turned off on
 * the Account page, with the password). Audits `users.security`.
 */
export async function resetTwoFactor(ctx: ServiceContext, id: string): Promise<User> {
  assertCan(ctx.actor, 'users.manage')
  const userId = normalizeUuid(id)
  if (!userId) throw notFound('User not found')
  if (userId === ctx.actor!.id.toLowerCase()) throw conflict('Turn off your own two-factor on your Account page')
  return ctx.db.transaction(async (tx) => {
    const [updated] = await tx.update(usersTable).set({ twoFactorEnabled: false }).where(eq(usersTable.id, userId)).returning(publicUserColumns)
    if (!updated) throw notFound('User not found')
    await tx.delete(authTwoFactors).where(eq(authTwoFactors.userId, userId))
    await recordAudit(tx, ctx, { action: 'users.security', targetType: 'user', targetId: userId, summary: `Reset two-factor of ${updated.email}` })
    return toUser(updated)
  })
}

/**
 * Ends the session of `headers`' cookie. Idempotent: without a valid session nothing happens. Audits
 * `users.logout` when a session ended. Returns the headers that clear the cookie.
 */
export async function signOut(ctx: ServiceContext, auth: EditorAuth, headers: Headers): Promise<Headers> {
  const session = await auth.api.getSession({ headers, query: { disableRefresh: true } })
  if (!session) return new Headers()
  const result = await auth.api.signOut({ headers, returnHeaders: true })
  const user = session.user as unknown as Pick<UserRow, 'id' | 'role' | 'name'>
  await recordAudit(ctx.db, { actor: actorOf(user), via: ctx.via }, {
    action: 'users.logout',
    targetType: 'user',
    targetId: user.id,
    summary: 'Signed out'
  })
  return result.headers
}

/**
 * The actor of the session cookie in `headers`, or `null` (never throws for a bad cookie): no or unknown session,
 * expired, or the user is inactive or an ai user. Better Auth extends a used session at most once a day (sliding
 * expiry); the returned headers then carry the renewed cookie. No audit entry (this runs on every request).
 */
export async function resolveSession(ctx: ServiceContext, auth: EditorAuth, headers: Headers): Promise<AuthResult<Actor | null>> {
  const result = await auth.api.getSession({ headers, returnHeaders: true })
  const user = result.response?.user as unknown as Pick<UserRow, 'id' | 'role' | 'name' | 'active' | 'customRole'> | undefined
  const actor = user && user.active && user.role !== 'ai' ? actorOf(user) : null
  return { value: actor, headers: result.headers }
}

/**
 * Turns a `Authorization: Bearer <token>` value into an actor.
 *
 * - Returns `null` when the token is unknown, expired, its user is inactive, or its scope ≠ `requiredScope`. A build
 *   token also passes where a read token is required: it reads like one, and may report builds besides.
 * - `mcp` tokens only resolve when the owning user has role `ai` (defence in depth; `createApiToken` enforces it too).
 * - Updates `last_used_at` at most once per minute per token, to avoid write amplification.
 * - No audit entry.
 */
export async function resolveApiToken(
  ctx: ServiceContext,
  rawToken: string,
  requiredScope: ApiTokenScope
): Promise<Actor | null> {
  if (!rawToken.startsWith('shd_')) return null
  const [row] = await ctx.db
    .select({
      id: apiTokens.id,
      scope: apiTokens.scope,
      grants: apiTokens.grants,
      expiresAt: apiTokens.expiresAt,
      user: { id: usersTable.id, role: usersTable.role, name: usersTable.name, active: usersTable.active, customRole: usersTable.customRole }
    })
    .from(apiTokens)
    .innerJoin(usersTable, eq(usersTable.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, hashToken(rawToken)))
  if (!row) return null
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null
  const scopeFits = row.scope === requiredScope || (requiredScope === 'read' && row.scope === 'build')
  if (!row.user.active || !scopeFits) return null
  if (row.scope === 'mcp' && row.user.role !== 'ai') return null

  await ctx.db.update(apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(and(
      eq(apiTokens.id, row.id),
      or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, new Date(Date.now() - TOKEN_TOUCH_INTERVAL_MS)))
    ))
  // A read token only reads, whatever its owner may do (see `can`).
  if (row.scope === 'read') return { ...actorOf(row.user), readOnly: true }
  // A build token reads, and reports builds (`deploy.report`).
  if (row.scope === 'build') return { ...actorOf(row.user), readOnly: true, build: true }
  // A data token only reaches its collections (decision 0041).
  if (row.scope === 'data') return { ...actorOf(row.user), grants: row.grants ?? {} }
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
  const [user] = id ? await ctx.db.select(publicUserColumns).from(usersTable).where(eq(usersTable.id, id)) : []
  if (!user) throw notFound('User not found')
  return toUser(user)
}

/**
 * Saves the signed-in user's admin language (any role; it is their own preference). Emails to them use it
 * (`languageGroups` in the email service). Nothing happens when it did not change; otherwise audited as
 * `users.update` on themselves.
 */
export async function setOwnLocale(ctx: ServiceContext, input: SetOwnLocaleInput): Promise<User> {
  if (!ctx.actor) throw unauthorized()
  const { locale } = parseInput(SetOwnLocaleInput, input)
  const id = normalizeUuid(ctx.actor.id)
  if (!id) throw notFound('User not found')
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select({ locale: usersTable.locale }).from(usersTable).where(eq(usersTable.id, id))
    if (!row) throw notFound('User not found')
    if (row.locale === locale) return
    await tx.update(usersTable).set({ locale }).where(eq(usersTable.id, id))
    await recordAudit(tx, ctx, { action: 'users.update', targetType: 'user', targetId: id, summary: `Set their admin language to ${locale === 'nl' ? 'Dutch' : 'English'}`, meta: { locale } })
  })
  return getCurrentUser(ctx)
}

/**
 * Changes the signed-in user's own name (decision 17; any role with an account). Nothing happens when it did not
 * change; otherwise audited as `users.update` on themselves. Their email changes with `requestEmailChange`.
 */
export async function updateOwnProfile(ctx: ServiceContext, input: UpdateOwnProfileInput): Promise<User> {
  if (!ctx.actor) throw unauthorized()
  const { name } = parseInput(UpdateOwnProfileInput, input)
  const id = normalizeUuid(ctx.actor.id)
  if (!id) throw notFound('User not found')
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, id))
    if (!row) throw notFound('User not found')
    if (row.name === name) return
    await tx.update(usersTable).set({ name }).where(eq(usersTable.id, id))
    await recordAudit(tx, ctx, { action: 'users.update', targetType: 'user', targetId: id, summary: `Changed their name to ${name}`, meta: { from: row.name, to: name } })
  })
  return getCurrentUser(ctx)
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
      ? or(ilike(usersTable.name, likePattern(parsed.search)), ilike(usersTable.email, likePattern(parsed.search)))
      : undefined,
    parsed.role ? eq(usersTable.role, parsed.role) : undefined
  )
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select(publicUserColumns).from(usersTable).where(where)
      .orderBy(asc(usersTable.name), asc(usersTable.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(usersTable).where(where)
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
 * - `invite` (decision 16): emails the invitation right after creating (`sendInvitation`). Only for a user without a
 *   password who is not an AI user (VALIDATION); CONFLICT before anything is created when email is not set up.
 */
export async function createUser(ctx: ServiceContext, input: CreateUserInput): Promise<User> {
  assertCan(ctx.actor, 'users.manage')
  const { email, name, role, password, invite, customRole } = parseInput(CreateUserInput, input)
  if (customRole) await checkCustomRole(ctx.db, role, customRole)
  if (role === 'ai' && password !== undefined) {
    throw validation('Invalid input', [{ path: 'password', message: 'AI users cannot have a password' }])
  }
  if (invite && (role === 'ai' || password !== undefined)) {
    throw validation('Invalid input', [{ path: 'invite', message: 'Only a user without a password can be invited' }])
  }
  if (invite && !await isEmailConfigured(ctx.db)) throw conflict('Set up email first')
  const passwordHash = password === undefined ? null : await hashPassword(password)

  let user: User
  try {
    user = await ctx.db.transaction(async (tx) => {
      const [created] = await tx.insert(usersTable).values({ email, name, role, customRole: customRole ?? null }).returning(publicUserColumns)
      if (passwordHash) {
        await tx.insert(authAccounts).values({ accountId: created!.id, providerId: 'credential', userId: created!.id, password: passwordHash })
      }
      await recordAudit(tx, ctx, {
        action: 'users.manage',
        targetType: 'user',
        targetId: created!.id,
        summary: `Created user ${email} (${customRole ?? role})`,
        meta: { email, role, ...(customRole ? { customRole } : {}), hasPassword: passwordHash !== null }
      })
      return toUser(created!)
    })
  } catch (error) {
    if (isUniqueViolation(error, 'users_email_unique')) throw duplicateEmail()
    throw error
  }
  if (invite) await sendInvitation(ctx, user.id)
  return user
}

/**
 * Updates a user's email, name, role or active flag.
 * - Permission: `users.manage`. NOT_FOUND for unknown id. CONFLICT on duplicate email.
 * - **Never removes the last admin**: when the change demotes or deactivates an active admin, every active
 *   admin row is locked (SELECT … FOR UPDATE, in id order so concurrent calls cannot deadlock) and the others are
 *   counted; none left → CONFLICT "At least one active admin is required".
 * - An actor may not deactivate or change the role of their own account (CONFLICT) — prevents lockout.
 * - Deactivating deletes the user's sessions; becoming `ai` also deletes sessions and removes the password;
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
        ? await tx.select({ id: usersTable.id }).from(usersTable)
            .where(and(eq(usersTable.role, 'admin'), eq(usersTable.active, true)))
            .orderBy(asc(usersTable.id))
            .for('update')
        : []
      const [before] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for('update')
      if (!before) throw notFound('User not found')

      const role = changes.role ?? before.role
      const after = {
        email: changes.email ?? before.email,
        name: changes.name ?? before.name,
        role,
        // Custom roles are for editors only (decision 0036): another role clears it.
        customRole: role === 'editor' ? (changes.customRole !== undefined ? changes.customRole : before.customRole) : null,
        active: changes.active ?? before.active
      }
      if (after.customRole && after.customRole !== before.customRole) await checkCustomRole(tx, role, after.customRole)
      const diff: Record<string, { from: unknown, to: unknown }> = {}
      for (const key of ['email', 'name', 'role', 'customRole', 'active'] as const) {
        if (after[key] !== before[key]) diff[key] = { from: before[key], to: after[key] }
      }
      if (Object.keys(diff).length === 0) return toUser(before)

      const deactivated = before.active && !after.active
      if (actor.id === userId && (deactivated || after.role !== before.role || after.customRole !== before.customRole)) {
        throw conflict('You cannot deactivate or change the role of your own account')
      }
      const wasActiveAdmin = before.role === 'admin' && before.active
      const isActiveAdmin = after.role === 'admin' && after.active
      if (wasActiveAdmin && !isActiveAdmin && !activeAdmins.some(admin => admin.id !== userId)) {
        throw conflict('At least one active admin is required')
      }

      const becameAi = after.role === 'ai' && before.role !== 'ai'
      if (deactivated || becameAi) await tx.delete(authSessions).where(eq(authSessions.userId, userId))
      if (becameAi) await tx.delete(authAccounts).where(credential(userId))
      if (before.role === 'ai' && after.role !== 'ai') {
        await tx.delete(apiTokens).where(and(eq(apiTokens.userId, userId), eq(apiTokens.scope, 'mcp')))
      }

      const [updated] = await tx.update(usersTable)
        .set(after)
        .where(eq(usersTable.id, userId))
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
 * Deletes a user account for good (GDPR erasure; known issue 2.7).
 * - Permission: `users.manage`. NOT_FOUND for unknown id. You cannot delete yourself (CONFLICT).
 * - **Never removes the last admin**: the active admins are locked as in `updateUser`; deleting the last one is a
 *   CONFLICT.
 * - Their sessions, sign-in records, two-factor, passkeys and API tokens go with the row (on delete cascade). What
 *   they made stays: content, media and audit entries keep their work but point at no one (on delete set null);
 *   audit entries keep the name they had then, as the record of who did what.
 * - Audits `users.manage` without their name or address (the account is gone; its personal data should be too).
 */
export async function deleteUser(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'users.manage')
  const userId = normalizeUuid(id)
  if (!userId) throw notFound('User not found')
  if (ctx.actor.id === userId) throw conflict('You cannot delete your own account')
  await ctx.db.transaction(async (tx) => {
    const activeAdmins = await tx.select({ id: usersTable.id }).from(usersTable)
      .where(and(eq(usersTable.role, 'admin'), eq(usersTable.active, true)))
      .orderBy(asc(usersTable.id))
      .for('update')
    const [before] = await tx.select({ role: usersTable.role, active: usersTable.active }).from(usersTable).where(eq(usersTable.id, userId)).for('update')
    if (!before) throw notFound('User not found')
    if (before.role === 'admin' && before.active && !activeAdmins.some(admin => admin.id !== userId)) {
      throw conflict('At least one active admin is required')
    }
    await tx.delete(usersTable).where(eq(usersTable.id, userId))
    await recordAudit(tx, ctx, { action: 'users.manage', targetType: 'user', targetId: userId, summary: `Deleted a user account (${before.role})` })
  })
}

/**
 * Changes a password.
 * - Own password (`userId` omitted or equal to the actor): requires a correct `currentPassword`
 *   (VALIDATION on `currentPassword` otherwise). No action permission needed. Better Auth revokes the caller's
 *   other sessions and issues a fresh one for this browser; the returned headers carry its cookie.
 * - Another user's password: permission `users.manage`; `currentPassword` not required. All of their sessions end.
 * - Target must not be an ai user (VALIDATION).
 * - Audits `users.password` without secrets.
 */
export async function changePassword(
  ctx: ServiceContext,
  auth: EditorAuth,
  input: ChangePasswordInput,
  headers: Headers
): Promise<Headers | null> {
  if (!ctx.actor) throw unauthorized()
  const actor = ctx.actor
  const { currentPassword, newPassword, userId } = parseInput(ChangePasswordInput, input)
  // A differently-cased own id must still count as "self".
  const targetId = userId ? userId.toLowerCase() : actor.id
  const self = targetId === actor.id
  if (!self) assertCan(actor, 'users.manage')

  const [user] = await ctx.db.select().from(usersTable).where(eq(usersTable.id, targetId))
  if (!user) throw notFound('User not found')
  if (user.role === 'ai') throw validation('AI users cannot have a password')

  const wrongCurrent = () => validation('Invalid input', [{ path: 'currentPassword', message: 'Current password is incorrect' }])
  let issued: Headers | null = null
  if (self) {
    if (!currentPassword) throw wrongCurrent()
    try {
      const result = await auth.api.changePassword({ body: { currentPassword, newPassword, revokeOtherSessions: true }, headers, returnHeaders: true })
      issued = result.headers
    } catch (error) {
      if (error instanceof APIError) throw wrongCurrent()
      throw error
    }
  } else {
    await ctx.db.transaction(tx => setPasswordOf(tx, targetId, newPassword))
  }
  await recordAudit(ctx.db, ctx, {
    action: 'users.password',
    targetType: 'user',
    targetId,
    summary: self ? 'Changed own password' : `Set password of ${user.email}`
  })
  return issued
}

/**
 * Lists API tokens (never hashes).
 * - Permission: `tokens.read`. Admins see all tokens; order by created_at desc.
 */
export async function listApiTokens(ctx: ServiceContext): Promise<ApiToken[]> {
  assertCan(ctx.actor, 'tokens.read')
  const rows = await ctx.db.select(publicTokenColumns).from(apiTokens)
    .orderBy(desc(apiTokens.createdAt), asc(apiTokens.id))
  return rows.map(toApiToken)
}

/**
 * Creates an API token and returns the raw value **once**.
 * - Permission: `tokens.manage`. Validated with `CreateApiTokenInput`.
 * - `userId` defaults to the actor. NOT_FOUND if the user does not exist; VALIDATION if inactive.
 * - `mcp` scope requires the target user to have role `ai` (VALIDATION otherwise) — AI never
 *   gets a human's permissions.
 * - `expiresAt` must be in the future when set.
 * - raw = `generateToken('shd')`; stores `hashToken(raw)` and `prefix = raw.slice(0, 10)`.
 * - Audits `tokens.manage` "Created <scope> token <name> for <user>".
 */
export async function createApiToken(ctx: ServiceContext, input: z.input<typeof CreateApiTokenInput>): Promise<CreatedApiToken> {
  assertCan(ctx.actor, 'tokens.manage')
  const { name, scope, userId, expiresAt, grants } = parseInput(CreateApiTokenInput, input)
  // A data token names its collections (decision 0041); the other scopes have none.
  if (scope === 'data') {
    const slugs = Object.keys(grants)
    if (!slugs.length) throw validation('Invalid input', [{ path: 'grants', message: 'Choose at least one collection' }])
    // A collection is known by its actions (registered with it), which the token's grants are checked against.
    const actions = new Set(listActions())
    const unknown = slugs.filter(slug => !actions.has(`collections.${slug}.read`) || slug === 'pages')
    if (unknown.length) throw validation('Invalid input', [{ path: 'grants', message: `Not a collection: ${unknown.join(', ')}` }])
  } else if (Object.keys(grants).length) {
    throw validation('Invalid input', [{ path: 'grants', message: 'Only data tokens have collections' }])
  }
  // The CLI's system actor has no row: its id is a valid uuid that finds nothing (NOT_FOUND).
  const ownerId = userId ? userId.toLowerCase() : normalizeUuid(ctx.actor.id)
  const expires = expiresAt === null ? null : new Date(expiresAt)
  if (expires && expires.getTime() <= Date.now()) {
    throw validation('Invalid input', [{ path: 'expiresAt', message: 'Must be in the future' }])
  }
  const raw = generateToken('shd')

  return ctx.db.transaction(async (tx) => {
    const [owner] = ownerId ? await tx.select().from(usersTable).where(eq(usersTable.id, ownerId)) : []
    if (!owner) throw notFound('User not found')
    if (!owner.active) throw validation('Invalid input', [{ path: 'userId', message: 'User is inactive' }])
    if (scope === 'mcp' && owner.role !== 'ai') {
      throw validation('Invalid input', [{ path: 'scope', message: 'MCP tokens must belong to an AI user' }])
    }
    const [created] = await tx.insert(apiTokens)
      .values({ userId: owner.id, name, scope, grants, tokenHash: hashToken(raw), prefix: raw.slice(0, 10), expiresAt: expires })
      .returning(publicTokenColumns)
    await recordAudit(tx, ctx, {
      action: 'tokens.manage',
      targetType: 'api_token',
      targetId: created!.id,
      summary: `Created ${scope} token ${name} for ${owner.email}`,
      meta: { userId: owner.id, scope, prefix: created!.prefix, expiresAt, ...(scope === 'data' ? { grants } : {}) }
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
    const [deleted] = await tx.delete(apiTokens).where(eq(apiTokens.id, tokenId)).returning(publicTokenColumns)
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
