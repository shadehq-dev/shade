import { actorOf } from './actor.ts'
import { assertRoom, assertTeamRoom } from '../../../../modules/operations/limits/server/index.ts'
// What counts toward the team members limit (decision 0004 point 15).
import './limit-counts.ts'
import { programActor } from '../../../../kernel/actor.ts'
import { bumpCounter, USAGE_OWNER } from '../../../../kernel/counters/index.ts'
import { advisoryLock, type DbOrTx } from '../../../../kernel/db/index.ts'
import type { Action } from '../../../../kernel/actions.ts'
import { AdminLocale, ChangePasswordInput, UpdateOwnProfileInput, CreateApiTokenInput, SetOwnLocaleInput, CreateTeamMemberInput, LoginInput, PasswordConfirmInput, TwoFactorCodeInput, UpdateTeamMemberInput, TeamListQuery, type Actor, type ApiToken, type CreatedApiToken, type LoginResponse, type TwoFactorSetup, type TeamMember, type CurrentTeamMember, type TeamOidcSettings } from '../shared/auth.ts'
import type { Paginated } from '../../../../kernel/common.ts'
import { and, asc, count, desc, eq, gt, ilike, inArray, isNull, lt, or } from 'drizzle-orm'
import type * as z from 'zod'
import { inTransaction, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import { changeOwnTeamPassword, checkTeamCode, checkTeamPassword, isAuthRefusal, readTeamSession, signInTeamMember, signOutTeamSession, startTeamOidcSignIn, startTeamTwoFactor, stopTeamTwoFactor, type AuthRefusal, type TeamAuth } from './auth-loader.ts'
import { generateToken, hashToken } from './crypto.ts'
import { hashPassword } from '../../../../kernel/passwords.ts'
import { assertUnchangedSince, conflict, forbidden, INVALID_INPUT, notFound, parseInput, permissionRefused, unauthorized, validation } from '../../../../kernel/errors.ts'
import { assertCan, assertInPerson, assertSignedIn, can, customRoleOf, listActions, mayHold, TOKEN_PRESETS, type TokenSurface } from '../../../../kernel/permissions.ts'
import { dataTokenActions, isDataTokenCollection } from '../../../content/entries/shared/index.ts'
import { isUniqueViolation, likePattern, normalizeUuid, pageOf, toIso, toIsoOrNull } from '../../../../kernel/service-helpers.ts'
import { isEmailConfigured } from '../../../../modules/email/email/server/index.ts'
import { emitEvent, recordAudit, recordAuditAlone, recordRefusal } from '../../../../kernel/events/index.ts'
import { readSiteSettings } from '../../../settings/settings/server/index.ts'
import { forgetPasswordLinks, invitationThroughProvider, sendInvitation } from './password-links.ts'
import { countPasswordCheck, passwordCheckFailed } from './passwords.ts'
import { endTeamSessions, followTeamMember, keepTeamLogin, removePassword, removeProviderLinks, removeTwoFactor, setPasswordOf, storePasswordHash, withTwoFactor } from './auth-store.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
import './events.ts'
import { apiTokens, teamLinks } from './team.sql.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { db } from './data.ts'
import { currentSessionId } from './confirm-identity.ts'
import { endPasskeyAddition, PASSKEY_ADDITION_MS } from './passkey-addition.ts'
import type { TeamOidcOptions } from './auth-common.ts'
import { teamRoles, teamMembers } from './identity.sql.ts'
import { assertGives, assertManages, scopeMeta, teamScopeOf } from './scope.ts'
import { TEAM_CREATION_LOCK } from './owner-setup.ts'

/** API tokens record `last_used_at` at most this often. */
const TOKEN_TOUCH_INTERVAL_MS = 60_000

/** The result of a Better Auth call made for a request, with the headers (cookies) the response must carry. */
export interface AuthResult<T> {
  value: T
  /** Response headers from Better Auth, e.g. `set-cookie` with the session cookie. */
  headers: Headers
}

const invalidLogin = () => unauthorized({ key: 'team.errors.invalidLogin' }, 'Invalid email or password')
const duplicateEmail = () => conflict({ key: 'team.errors.emailTaken' }, 'A team member with this email already exists')

type TeamMemberRow = typeof teamMembers.$inferSelect

/** The columns of a team member the API returns. */
const publicTeamMemberColumns = {
  id: teamMembers.id,
  email: teamMembers.email,
  name: teamMembers.name,
  role: teamMembers.role,
  customRole: teamMembers.customRole,
  active: teamMembers.active,
  needsRole: teamMembers.needsRole,
  lastLoginAt: teamMembers.lastLoginAt,
  locale: teamMembers.locale,
  createdAt: teamMembers.createdAt,
  updatedAt: teamMembers.updatedAt
}

/** Every API token column except the hash. */
const publicTokenColumns = {
  id: apiTokens.id,
  teamMemberId: apiTokens.teamMemberId,
  name: apiTokens.name,
  prefix: apiTokens.prefix,
  kind: apiTokens.kind,
  grants: apiTokens.grants,
  actions: apiTokens.actions,
  lastUsedAt: apiTokens.lastUsedAt,
  expiresAt: apiTokens.expiresAt,
  createdAt: apiTokens.createdAt
}

/** A member as the API answers it; `twoFactorEnabled` from the sign-in's own record (`withTwoFactor`). */
function toTeamMember(row: Pick<TeamMemberRow, keyof typeof publicTeamMemberColumns>, twoFactorEnabled: boolean): TeamMember {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    // The role's name and grants from the roles the API loaded (decision 0010, decision 0010 point 3).
    customRole: row.customRole && row.role === 'editor' ? customRoleOf(row.customRole) ?? { key: row.customRole, name: row.customRole, grants: [] } : null,
    active: row.active,
    needsRole: row.needsRole,
    twoFactorEnabled,
    lastLoginAt: toIsoOrNull(row.lastLoginAt),
    locale: AdminLocale.safeParse(row.locale).data ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  }
}

function toApiToken(row: Omit<typeof apiTokens.$inferSelect, 'tokenHash'>): ApiToken {
  return {
    id: row.id,
    teamMemberId: row.teamMemberId,
    name: row.name,
    prefix: row.prefix,
    kind: row.kind,
    grants: row.grants ?? {},
    actions: row.actions ?? [],
    lastUsedAt: toIsoOrNull(row.lastUsedAt),
    expiresAt: toIsoOrNull(row.expiresAt),
    createdAt: toIso(row.createdAt)
  }
}

/**
 * A custom role may be given to editors only, and must exist (decision 0010). In the save's transaction: the role is
 * held (FOR SHARE) until the save commits, so a delete of it at the same moment waits and then finds it in use, or goes
 * first and this answers that it does not exist (concurrency pass CP1).
 */
async function checkCustomRole(tx: DbOrTx, role: string, key: string): Promise<void> {
  if (role !== 'editor') throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'customRole', message: 'Only editors can have a custom role', key: 'team.errors.customRoleEditorsOnly' }])
  const [found] = await tx.select({ key: teamRoles.key }).from(teamRoles).where(eq(teamRoles.key, key)).for('share')
  if (!found) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'customRole', message: 'This role does not exist', key: 'team.errors.roleMissing' }])
}

/** The password sign-in account of a team member (Better Auth's `credential` provider). */

/** The API shape of a team member, read again after Better Auth changed it. */
async function loadTeamMember(ctx: ServiceContext, memberId: string): Promise<TeamMember> {
  const [row] = await db(ctx).select(publicTeamMemberColumns).from(teamMembers).where(eq(teamMembers.id, memberId))
  if (!row) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  return toTeamMember(row, (await withTwoFactor(db(ctx), [row.id])).has(row.id))
}

/**
 * Signs an editor in with email + password (Better Auth).
 *
 * - No permission check (anonymous by definition); `ctx.actor` is ignored.
 * - Missing team member, wrong password, inactive team member, ai team member, no password: UNAUTHORIZED "Invalid email or password",
 *   identical in every case. Better Auth hashes the password even for unknown emails, so timing does not reveal
 *   which emails have accounts; inactive and ai team members are refused only after the password check (auth.ts).
 * - Editors with two-factor get `twoFactorRequired` and a short-lived cookie for `verifyTwoFactor`; no session yet.
 * - New sessions set `last_login_at` and are audited as `team.login` (auth.ts); every refusal is audited as
 *   `team.login-failed`, with the email address tried and the IP hashed (`request.ip`, decision 0018).
 * - `headers`: the request's headers (IP and team member agent are stored with the session). Returns the cookies to set.
 */
export async function signIn(ctx: ServiceContext, auth: TeamAuth, input: LoginInput, headers: Headers, request: { ip?: string | null } = {}): Promise<AuthResult<LoginResponse>> {
  const { email, password } = parseInput(LoginInput, input)
  let result
  try {
    result = await signInTeamMember(auth, { email, password }, headers)
  } catch (error) {
    if (isAuthRefusal(error)) {
      await signInFailed(ctx, { email, method: 'password', ip: request.ip })
      // SHADE_OIDC_REQUIRED: the password was right, and they are told where to sign in instead (decision 0009 point 10).
      if (error.code === 'SHADE_PROVIDER_REQUIRED') throw unauthorized({ key: 'team.errors.signInThroughProvider' }, 'Sign in through your organisation\'s account')
      throw invalidLogin()
    }
    throw error
  }
  if (!result.memberId) return { value: { twoFactorRequired: true }, headers: result.headers }
  return { value: { twoFactorRequired: false, teamMember: await loadTeamMember(ctx, result.memberId) }, headers: result.headers }
}

/**
 * Second sign-in step for editors with two-factor: a code from their app (or a backup code, each usable once).
 * Needs the cookie `signIn` set. A wrong or expired code: UNAUTHORIZED "Invalid code" (repeated failures lock the
 * step for a while, Better Auth). A wrong code is audited as `team.login-failed` (without an email address: the
 * step does not know it). Returns the team member and the session cookie.
 */
export async function verifyTwoFactor(ctx: ServiceContext, auth: TeamAuth, input: TwoFactorCodeInput, headers: Headers, request: { ip?: string | null } = {}): Promise<AuthResult<TeamMember>> {
  const { code, backup, trustDevice } = parseInput(TwoFactorCodeInput, input)
  let result
  try {
    result = await checkTeamCode(auth, { code, backup, trustDevice }, headers, true)
  } catch (error) {
    if (isAuthRefusal(error)) {
      await signInFailed(ctx, { email: null, method: backup ? 'backup-code' : 'two-factor', ip: request.ip })
      throw unauthorized({ key: 'team.errors.invalidCode' }, 'Invalid code')
    }
    throw error
  }
  if (!result.memberId) throw unauthorized({ key: 'team.errors.invalidCode' }, 'Invalid code')
  return { value: await loadTeamMember(ctx, result.memberId), headers: result.headers }
}

/**
 * Starts a sign-in through one of the team's identity providers (decision 0009 point 10). No permission check
 * (anonymous by definition). The provider sends the browser back to the admin's home, or to its sign-in page with
 * `?error=` when the sign-in was refused there or here. NOT_FOUND for a provider that isn't set up.
 */
export async function startOidcSignIn(ctx: ServiceContext, auth: TeamAuth, provider: string, headers: Headers): Promise<AuthResult<{ url: string }>> {
  const admin = (ctx.adminUrl ?? auth.address).replace(/\/+$/, '')
  try {
    const started = await startTeamOidcSignIn(auth, { provider, callbackURL: `${admin}/`, errorCallbackURL: `${admin}/login` }, headers)
    return { value: { url: started.url }, headers: started.headers }
  } catch (error) {
    if (isAuthRefusal(error)) throw notFound({ key: 'team.errors.providerNotFound' }, 'No such identity provider')
    throw error
  }
}

/**
 * The team's identity providers for the Team screen (decision 0009 point 10): which are set, the domains and whether
 * editors must use them, with the redirect address each provider needs. `null` when none is set. Admins only.
 */
export function describeTeamOidc(ctx: ServiceContext, oidc: TeamOidcOptions | null | undefined, address: string): TeamOidcSettings | null {
  assertCan(ctx.actor, 'team.manage')
  if (!oidc) return null
  const admin = (ctx.adminUrl ?? address).replace(/\/+$/, '')
  return {
    providers: oidc.providers.map(provider => ({ id: provider.id, redirectUri: `${admin}/api/auth/callback/${provider.id}` })),
    domains: [...oidc.domains],
    required: oidc.required
  }
}

/** Audits a sign-in through an identity provider that was refused (decision 0009 point 10), like a wrong password. */
export async function oidcSignInFailed(ctx: ServiceContext, attempt: { provider: string, ip?: string | null }): Promise<void> {
  await signInFailed(ctx, { email: null, method: 'oidc', provider: attempt.provider, ip: attempt.ip })
}

/**
 * Audits a refused sign-in (decision 0018; `recordRefusal`, every one, which the failed sign-ins' rule counts): the
 * address tried (lowercase) and the IP as a keyed hash, like a successful sign-in's. Kept for the audit log's period.
 * The refusal stands when it cannot be recorded.
 */
async function signInFailed(ctx: ServiceContext, attempt: { email: string | null, method: string, provider?: string, ip?: string | null }): Promise<void> {
  await recordRefusal(ctx, {
    kind: 'sign-in',
    via: 'admin',
    subject: attempt.method,
    windowMs: null,
    action: 'team.login-failed',
    targetType: 'team-member',
    summary: attempt.method === 'password' || attempt.method === 'oidc' ? 'Failed sign-in' : 'Failed sign-in code',
    meta: { email: attempt.email?.trim().toLowerCase() ?? null, ipHash: attempt.ip && ctx.vault ? ctx.vault.hash(attempt.ip) : null, method: attempt.method, ...(attempt.provider ? { provider: attempt.provider } : {}) }
  })
}

/** The sign-in's answer to a wrong password. */
const isWrongPassword = (error: AuthRefusal) => error.code === 'INVALID_PASSWORD'

/**
 * A wrong password is a field error, audited as a failed sign-in (`passwordCheckFailed`); anything else (no or stale
 * session) means signing in again.
 */
async function passwordError(ctx: ServiceContext, memberId: string, error: AuthRefusal) {
  if (!isWrongPassword(error)) return unauthorized()
  await passwordCheckFailed(ctx, memberId)
  return validation(INVALID_INPUT, 'Invalid input', [{ path: 'password', message: 'Password is incorrect', key: 'team.errors.passwordWrong' }])
}

/**
 * Lets this session add a passkey for the next five minutes, confirmed with the password (review F2). A passkey signs
 * in without the password or a code, so a session alone, a stolen cookie, is not enough to add one; this asks what
 * turning two-factor on asks. VALIDATION on `password` when it is wrong; UNAUTHORIZED without the member's session;
 * RATE_LIMITED past `PASSWORD_CHECKS` (security review S1).
 */
export async function allowPasskeyAddition(ctx: ServiceContext, auth: TeamAuth, input: PasswordConfirmInput, headers: Headers): Promise<{ ok: true }> {
  assertInPerson(ctx.actor)
  const { password } = parseInput(PasswordConfirmInput, input)
  const sessionId = await currentSessionId(ctx, auth, headers)
  await countPasswordCheck(ctx, ctx.actor.id)
  try {
    await checkTeamPassword(auth, password, headers)
  } catch (error) {
    if (isAuthRefusal(error)) throw await passwordError(ctx, ctx.actor.id, error)
    throw error
  }
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await endPasskeyAddition(tx, sessionId)
    await tx.insert(teamLinks).values({ kind: 'passkey', key: sessionId, memberId: ctx.actor!.id, expiresAt: new Date(Date.now() + PASSKEY_ADDITION_MS) })
  })
  return { ok: true }
}

/**
 * Refuses to start adding a passkey (Better Auth's `/passkey/generate-register-options`) without the leave
 * `allowPasskeyAddition` gave this session (FORBIDDEN). Without a session Better Auth refuses on its own.
 */
export async function assertPasskeyAdditionAllowed(ctx: DataContext, auth: TeamAuth, headers: Headers): Promise<void> {
  const { session } = await readTeamSession(auth, headers)
  if (!session) return
  const [ticket] = await db(ctx).select({ id: teamLinks.id }).from(teamLinks).where(and(
    eq(teamLinks.kind, 'passkey'),
    eq(teamLinks.key, session.id),
    eq(teamLinks.memberId, session.memberId),
    gt(teamLinks.expiresAt, new Date())
  ))
  if (!ticket) throw forbidden({ key: 'team.errors.passkeyNeedsPassword' }, 'Confirm your password before adding a passkey')
}

/**
 * Starts two-factor for the signed-in editor, confirmed with their password: returns the `otpauth://` link (shown as
 * a QR code) and backup codes. Two-factor is on only after `confirmTwoFactor` with a code from the app. RATE_LIMITED past
 * `PASSWORD_CHECKS` (security review S1).
 */
export async function startTwoFactor(ctx: ServiceContext, auth: TeamAuth, input: PasswordConfirmInput, headers: Headers): Promise<TwoFactorSetup> {
  assertInPerson(ctx.actor)
  const { password } = parseInput(PasswordConfirmInput, input)
  await countPasswordCheck(ctx, ctx.actor.id)
  try {
    return await startTeamTwoFactor(auth, password, headers)
  } catch (error) {
    if (isAuthRefusal(error)) throw await passwordError(ctx, ctx.actor.id, error)
    throw error
  }
}

/** Turns two-factor on with the first code from the app. Audits `team.security`. */
export async function confirmTwoFactor(ctx: ServiceContext, auth: TeamAuth, input: TwoFactorCodeInput, headers: Headers): Promise<AuthResult<TeamMember>> {
  assertInPerson(ctx.actor)
  const actor = ctx.actor
  const { code } = parseInput(TwoFactorCodeInput, input)
  let result
  try {
    result = await checkTeamCode(auth, { code, backup: false }, headers, false)
  } catch (error) {
    if (isAuthRefusal(error)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'code', message: 'Invalid code', key: 'team.errors.invalidCode' }])
    throw error
  }
  await recordAuditAlone(ctx, ctx, { action: 'team.security', targetType: 'team-member', targetId: actor.id, summary: 'Turned on two-factor' })
  return { value: await loadTeamMember(ctx, actor.id), headers: result.headers }
}

/** Turns two-factor off for the signed-in editor, confirmed with their password. Audits `team.security`; RATE_LIMITED past `PASSWORD_CHECKS`. */
export async function disableTwoFactor(ctx: ServiceContext, auth: TeamAuth, input: PasswordConfirmInput, headers: Headers): Promise<TeamMember> {
  assertInPerson(ctx.actor)
  const actor = ctx.actor
  const { password } = parseInput(PasswordConfirmInput, input)
  await countPasswordCheck(ctx, actor.id)
  try {
    await stopTeamTwoFactor(auth, password, headers)
  } catch (error) {
    if (isAuthRefusal(error)) throw await passwordError(ctx, actor.id, error)
    throw error
  }
  await recordAuditAlone(ctx, ctx, { action: 'team.security', targetType: 'team-member', targetId: actor.id, summary: 'Turned off two-factor' })
  return loadTeamMember(ctx, actor.id)
}

/**
 * Removes another editor's two-factor (lost phone, no backup codes left). Permission `team.manage`; they sign in
 * with their password next time and can set it up again. Not for one's own account (CONFLICT: that is turned off on
 * the Account page, with the password). Audits `team.security`.
 */
export async function resetTwoFactor(ctx: ServiceContext, id: string): Promise<TeamMember> {
  assertCan(ctx.actor, 'team.manage')
  const memberId = normalizeUuid(id)
  if (!memberId) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  if (memberId === ctx.actor!.id.toLowerCase()) throw conflict({ key: 'team.errors.ownTwoFactor' }, 'Turn off your own two-factor on your Account page')
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [member] = await tx.select(publicTeamMemberColumns).from(teamMembers).where(eq(teamMembers.id, memberId)).for('update')
    if (!member) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
    await removeTwoFactor(tx, memberId)
    await recordAudit(inTx, ctx, { action: 'team.security', targetType: 'team-member', targetId: memberId, summary: `Reset two-factor of ${member.email}` })
    return toTeamMember(member, false)
  })
}

/**
 * Ends the session of `headers`' cookie. Idempotent: without a valid session nothing happens. Audits
 * `team.logout` when a session ended. Returns the headers that clear the cookie.
 */
export async function signOut(ctx: ServiceContext, auth: TeamAuth, headers: Headers): Promise<Headers> {
  const { session } = await readTeamSession(auth, headers)
  if (!session) return new Headers()
  const cleared = await signOutTeamSession(auth, headers)
  const [member] = await db(ctx).select().from(teamMembers).where(eq(teamMembers.id, session.memberId))
  if (member) {
    await recordAuditAlone(ctx, { actor: actorOf(member), via: ctx.via }, {
      action: 'team.logout',
      targetType: 'team-member',
      targetId: member.id,
      summary: 'Signed out'
    })
  }
  return cleared
}

/**
 * The id of the team member's session the cookie in `headers` names, or null: what a flow that leaves the admin and
 * comes back (an OAuth2 connection, decision 0002 point 9.9) binds itself to, so it finishes only in the session that
 * started it. Never extends the session; no audit entry.
 */
export async function teamSessionId(auth: TeamAuth, headers: Headers): Promise<string | null> {
  return (await readTeamSession(auth, headers)).session?.id ?? null
}

/**
 * The actor of the session cookie in `headers`, or `null` (never throws for a bad cookie): no or unknown session,
 * expired, or the team member is inactive or an ai team member. Better Auth extends a used session at most once a day (sliding
 * expiry); the returned headers then carry the renewed cookie. With `refresh: false` (the admin's background polls) it is
 * never extended, so an idle open tab ends at the idle limit. No audit entry (this runs on every request).
 */
export async function resolveSession(ctx: ServiceContext, auth: TeamAuth, headers: Headers, options: { refresh?: boolean } = {}): Promise<AuthResult<Actor | null>> {
  const result = await readTeamSession(auth, headers, options.refresh !== false)
  const [member] = result.session ? await db(ctx).select().from(teamMembers).where(eq(teamMembers.id, result.session.memberId)) : []
  const actor = member && member.active && member.role !== 'ai' ? actorOf(member) : null
  return { value: actor, headers: result.headers }
}

/**
 * Turns a `Authorization: Bearer <token>` value into an actor, for the API `surface` it was sent to (decision 0010
 * point 5).
 *
 * - Returns `null` when the token is unknown, expired, its team member is inactive, or its kind does not serve `surface`
 *   (`TOKEN_PRESETS`): read and build tokens the content API, data tokens the data API, automation tokens the admin
 *   API by bearer, MCP tokens MCP, and a program's token the content and data APIs.
 * - `mcp` tokens only resolve when the owning team member has role `ai` (defence in depth; `createApiToken` enforces it too).
 * - A `program` token (decision 0006 point 2) acts as its program (`programActor`, named by the token), its own
 *   principal, with exactly its actions; its owner, the admin who approved it, must still be active.
 * - Every other token acts as its member, with the member's role as it is now **and** the token's own set
 *   (`TOKEN_PRESETS`): what the member loses, the token loses at once. An automation token is never an ai team member's.
 * - Updates `last_used_at` at most once per minute per token, to avoid write amplification.
 * - No audit entry.
 */
export async function resolveApiToken(
  ctx: ServiceContext,
  rawToken: string,
  surface: TokenSurface
): Promise<Actor | null> {
  return (await resolveApiTokenUse(ctx, rawToken, surface))?.actor ?? null
}

/** `resolveApiToken`, with the token's id: the API records the call under it (its recent calls, `token-requests.ts`). */
export async function resolveApiTokenUse(
  ctx: ServiceContext,
  rawToken: string,
  surface: TokenSurface
): Promise<{ actor: Actor, tokenId: string } | null> {
  if (!rawToken.startsWith('shd_')) return null
  const [row] = await db(ctx)
    .select({
      id: apiTokens.id,
      kind: apiTokens.kind,
      name: apiTokens.name,
      grants: apiTokens.grants,
      actions: apiTokens.actions,
      expiresAt: apiTokens.expiresAt,
      lastUsedAt: apiTokens.lastUsedAt,
      teamMember: { id: teamMembers.id, role: teamMembers.role, name: teamMembers.name, active: teamMembers.active, customRole: teamMembers.customRole }
    })
    .from(apiTokens)
    .innerJoin(teamMembers, eq(teamMembers.id, apiTokens.teamMemberId))
    .where(eq(apiTokens.tokenHash, hashToken(rawToken)))
  if (!row) return null
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null
  if (!row.teamMember.active || !TOKEN_PRESETS[row.kind].surfaces.includes(surface)) return null
  if (row.kind === 'mcp' && row.teamMember.role !== 'ai') return null
  if (row.kind === 'automation' && row.teamMember.role === 'ai') return null

  // The last use is written at most once an interval, and only sent when the one read is older (read and publish speed
  // RP4): before, an UPDATE that matched no row went with every request. Two requests at once may both send it; the
  // condition keeps the second from writing again.
  const stale = new Date(Date.now() - TOKEN_TOUCH_INTERVAL_MS)
  if (!row.lastUsedAt || row.lastUsedAt < stale) {
    await db(ctx).update(apiTokens)
      .set({ lastUsedAt: new Date() })
      .where(and(eq(apiTokens.id, row.id), or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, stale))))
  }
  // A program's token acts as the program, with what its declaration uses (decision 0006 point 2).
  if (row.kind === 'program') return { actor: programActor(row.name, row.actions ?? []), tokenId: row.id }
  // Every other token acts as its member, within its own set (decision 0010 point 5).
  const actions = row.kind === 'data' ? dataTokenActions(row.grants ?? {}) : row.kind === 'automation' ? [...row.actions ?? []] : []
  return { actor: { ...actorOf(row.teamMember), token: { kind: row.kind, actions } }, tokenId: row.id }
}

/**
 * Returns the signed-in team member's own record (for `/api/auth/me` and the account page).
 * - Requires an actor (UNAUTHORIZED otherwise); no action permission needed — everyone may read themselves.
 * - NOT_FOUND if the team member row disappeared.
 */
export async function getCurrentTeamMember(ctx: ServiceContext): Promise<CurrentTeamMember> {
  assertSignedIn(ctx.actor)
  const id = normalizeUuid(ctx.actor.id)
  const [teamMember] = id ? await db(ctx).select(publicTeamMemberColumns).from(teamMembers).where(eq(teamMembers.id, id)) : []
  if (!teamMember) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  return { ...toTeamMember(teamMember, (await withTwoFactor(db(ctx), [teamMember.id])).has(teamMember.id)), siteTimeZone: (await readSiteSettings(ctx)).timeZone }
}

/**
 * Saves the signed-in team member's admin language (any role; it is their own preference). Emails to them use it
 * (`languageGroups` in the email service). Nothing happens when it did not change; otherwise audited as
 * `team.update` on themselves.
 */
export async function setOwnLocale(ctx: ServiceContext, input: SetOwnLocaleInput): Promise<CurrentTeamMember> {
  assertInPerson(ctx.actor)
  const { locale } = parseInput(SetOwnLocaleInput, input)
  const id = normalizeUuid(ctx.actor.id)
  if (!id) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.select({ locale: teamMembers.locale }).from(teamMembers).where(eq(teamMembers.id, id))
    if (!row) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
    if (row.locale === locale) return
    await tx.update(teamMembers).set({ locale }).where(eq(teamMembers.id, id))
    await recordAudit(inTx, ctx, { action: 'team.update', targetType: 'team-member', targetId: id, summary: `Set their admin language to ${locale === 'nl' ? 'Dutch' : 'English'}`, meta: { locale } })
  })
  return getCurrentTeamMember(ctx)
}

/**
 * Changes the signed-in team member's own name (decision 17; any role with an account). Nothing happens when it did not
 * change; otherwise audited as `team.update` on themselves. Their email changes with `requestEmailChange`.
 */
export async function updateOwnProfile(ctx: ServiceContext, input: UpdateOwnProfileInput): Promise<CurrentTeamMember> {
  assertInPerson(ctx.actor)
  const { name } = parseInput(UpdateOwnProfileInput, input)
  const id = normalizeUuid(ctx.actor.id)
  if (!id) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.select({ name: teamMembers.name }).from(teamMembers).where(eq(teamMembers.id, id))
    if (!row) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
    if (row.name === name) return
    await tx.update(teamMembers).set({ name }).where(eq(teamMembers.id, id))
    await followTeamMember(tx, id)
    await recordAudit(inTx, ctx, { action: 'team.update', targetType: 'team-member', targetId: id, summary: `Changed their name to ${name}`, meta: { from: row.name, to: name } })
  })
  return getCurrentTeamMember(ctx)
}

/**
 * Lists team members.
 * - Permission: `team.read`; or a module role that manages others (module roles), which lists only the editors whose
 *   role it manages.
 * - `search` matches name or email (ILIKE, wildcards escaped); `role` keeps one role. Order: name asc. Paginated.
 * - Never selects `password_hash`.
 */
export async function listTeamMembers(ctx: ServiceContext, query: z.input<typeof TeamListQuery>): Promise<Paginated<TeamMember>> {
  const scope = teamScopeOf(ctx.actor, 'team.read')
  const parsed = parseInput(TeamListQuery, query)
  const where = and(
    parsed.search
      ? or(ilike(teamMembers.name, likePattern(parsed.search)), ilike(teamMembers.email, likePattern(parsed.search)))
      : undefined,
    parsed.role ? eq(teamMembers.role, parsed.role) : undefined,
    scope.all ? undefined : and(eq(teamMembers.role, 'editor'), inArray(teamMembers.customRole, [...scope.gives]))
  )
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    db(ctx).select(publicTeamMemberColumns).from(teamMembers).where(where)
      .orderBy(asc(teamMembers.name), asc(teamMembers.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(teamMembers).where(where)
  ])
  const twoFactor = await withTwoFactor(db(ctx), rows.map(row => row.id))
  return { items: rows.map(row => toTeamMember(row, twoFactor.has(row.id))), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Creates a team member.
 * - Permission: `team.manage`.
 * - Validated with `CreateUserInput` (email trimmed and lowercased). CONFLICT when the email exists.
 * - `ai` team members must not have a password (VALIDATION); others without a password cannot log in until an admin
 *   sets one via `changePassword`.
 * - Audits `team.manage` "Created team member <email> (<role>)". Never puts the password in meta.
 * - `invite` (decision 16): emails the invitation right after creating (`sendInvitation`). Only for a team member without a
 *   password who is not an AI team member (VALIDATION); CONFLICT before anything is created when email is not set up. The
 *   member is created either way: an invitation that could not be sent answers `invitationSent: false` (review F2), to
 *   be sent again from the team list, never an error for a member that exists.
 * - A module role that manages others (module roles) creates only editors with a role it manages, without a password
 *   (they choose it through the invitation); FORBIDDEN otherwise. Audited with the module's name.
 */
export async function createTeamMember(ctx: ServiceContext, input: CreateTeamMemberInput): Promise<TeamMember & { invitationSent?: false }> {
  const scope = teamScopeOf(ctx.actor)
  const { email, name, role, password, invite, customRole } = parseInput(CreateTeamMemberInput, input)
  assertGives(scope, role, customRole)
  if (!scope.all && password !== undefined) throw permissionRefused('team.manage', 'Only an admin sets another team member\'s password: invite them instead')
  if (customRole && role !== 'editor') await checkCustomRole(db(ctx), role, customRole)
  if (role === 'ai' && password !== undefined) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'password', message: 'AI team members cannot have a password', key: 'team.errors.aiNoPassword' }])
  }
  if (invite && (role === 'ai' || password !== undefined)) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'invite', message: 'Only a team member without a password can be invited', key: 'team.errors.inviteHasPassword' }])
  }
  if (invite && invitationThroughProvider(ctx.teamOidcRequired, role)) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'invite', message: 'This team member signs in through the identity provider: no invitation is needed', key: 'team.errors.inviteThroughProvider' }])
  }
  if (invite && !await isEmailConfigured(ctx)) throw conflict({ key: 'team.errors.setUpEmail' }, 'Set up email first')
  const passwordHash = password === undefined ? null : await hashPassword(password)

  let teamMember: TeamMember
  try {
    teamMember = await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      // The owner's first visit checks under this lock that nobody exists (owner-setup.ts): take it here too, so a
      // `create-admin` at that moment waits for it, or it for this one, and never makes a second first admin.
      await advisoryLock(tx, TEAM_CREATION_LOCK)
      if (customRole) await checkCustomRole(tx, role, customRole)
      // The instance's limits (decision 0004 point 15): one more active team member, and the database.
      await assertRoom(inTx, 'team-members')
      await assertTeamRoom(inTx, ctx.actor!)
      const [created] = await tx.insert(teamMembers).values({ email, name, role, customRole: customRole ?? null }).returning(publicTeamMemberColumns)
      // The team members counter (RS5h): one more active member, in the same transaction.
      await bumpCounter(tx, USAGE_OWNER, 'team-members', 1)
      if (passwordHash) await storePasswordHash(tx, created!.id, passwordHash)
      // An invited member can sign in through an identity provider before choosing a password (decision 0009 point 10).
      else if (role !== 'ai') await keepTeamLogin(tx, created!.id)
      await recordAudit(inTx, ctx, {
        action: 'team.manage',
        targetType: 'team-member',
        targetId: created!.id,
        summary: `Created teamMember ${email} (${customRole ?? role})`,
        meta: { email, role, ...(customRole ? { customRole } : {}), hasPassword: passwordHash !== null, ...scopeMeta(scope) }
      })
      return toTeamMember(created!, false)
    })
  } catch (error) {
    if (isUniqueViolation(error, 'team_members_email_unique')) throw duplicateEmail()
    throw error
  }
  if (invite) {
    try {
      await sendInvitation(ctx, teamMember.id)
    } catch (error) {
      ctx.log.warn(`the invitation of team member ${teamMember.id} could not be sent`, { error })
      return { ...teamMember, invitationSent: false }
    }
  }
  return teamMember
}

/** The fields of a team member an update may change. */
type MemberFields = Pick<TeamMemberRow, 'email' | 'name' | 'role' | 'customRole' | 'active'>
/** What an update changed, field by field: the audit entry's `changes`. */
type MemberDiff = Record<string, { from: unknown, to: unknown }>

/**
 * Locks the active admins first (stable order), then the target, so concurrent demotions serialise; the admins only
 * when the change touches a role or the active flag. Then the caller's scope and the form's version: a module role
 * changes only the role, within its list, and whether the member is active.
 */
async function loadMemberForUpdate(tx: DbOrTx, scope: ReturnType<typeof teamScopeOf>, memberId: string, changes: UpdateTeamMemberInput): Promise<{ activeAdmins: { id: string }[], before: TeamMemberRow }> {
  const activeAdmins = changes.role !== undefined || changes.active !== undefined
    ? await tx.select({ id: teamMembers.id }).from(teamMembers)
        .where(and(eq(teamMembers.role, 'admin'), eq(teamMembers.active, true)))
        .orderBy(asc(teamMembers.id))
        .for('update')
    : []
  const [before] = await tx.select().from(teamMembers).where(eq(teamMembers.id, memberId)).for('update')
  assertManages(scope, before)
  if (!before) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  assertUnchangedSince(changes.baseUpdatedAt, before.updatedAt)
  if (!scope.all) {
    // Only the role, within the list, and whether they are active.
    if ((changes.email !== undefined && changes.email !== before.email) || (changes.name !== undefined && changes.name !== before.name)) assertManages(scope, undefined)
    if (changes.role !== undefined || changes.customRole !== undefined) assertGives(scope, changes.role, changes.customRole === undefined ? before.customRole : changes.customRole)
  }
  return { activeAdmins, before }
}

/**
 * The member as the change leaves them, and whether they still need a role. Checks a newly given custom role, refuses
 * reactivating a member whose module role went without a role chosen, and makes room for one more active member.
 */
async function applyChanges(tx: DbOrTx, before: TeamMemberRow, changes: UpdateTeamMemberInput): Promise<{ after: MemberFields, needsRole: boolean }> {
  const role = changes.role ?? before.role
  const after = {
    email: changes.email ?? before.email,
    name: changes.name ?? before.name,
    role,
    // Custom roles are for editors only (decision 0010): another role clears it.
    customRole: role === 'editor' ? (changes.customRole !== undefined ? changes.customRole : before.customRole) : null,
    active: changes.active ?? before.active
  }
  if (after.customRole && after.customRole !== before.customRole) await checkCustomRole(tx, role, after.customRole)
  // Module roles: never back to the editor defaults by fallback.
  const roleChosen = changes.customRole !== undefined || (changes.role !== undefined && changes.role !== 'editor')
  if (before.needsRole && after.active && !before.active && !roleChosen) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'customRole', message: 'Give this team member a role to reactivate them: their plugin role is gone', key: 'team.errors.needsRole' }])
  }
  const needsRole = before.needsRole && !roleChosen
  // Made active again: one more active team member (decision 0004 point 15).
  if (after.active && !before.active) await assertRoom({ db: tx }, 'team-members')
  return { after, needsRole }
}

/** The fields the update changes, from and to; empty when it changes nothing. */
function diffMember(before: TeamMemberRow, after: MemberFields, needsRole: boolean): MemberDiff {
  const diff: MemberDiff = {}
  for (const key of ['email', 'name', 'role', 'customRole', 'active'] as const) {
    if (after[key] !== before[key]) diff[key] = { from: before[key], to: after[key] }
  }
  if (needsRole !== before.needsRole) diff.needsRole = { from: before.needsRole, to: needsRole }
  return diff
}

/** CONFLICT when the actor deactivates or changes the role of their own account, or the change leaves no active admin. */
function refuseUpdate(actorId: string, memberId: string, before: TeamMemberRow, after: MemberFields, activeAdmins: { id: string }[]): void {
  const deactivated = before.active && !after.active
  if (actorId === memberId && (deactivated || after.role !== before.role || after.customRole !== before.customRole)) {
    throw conflict({ key: 'team.errors.ownAccountChange' }, 'You cannot deactivate or change the role of your own account')
  }
  const wasActiveAdmin = before.role === 'admin' && before.active
  const isActiveAdmin = after.role === 'admin' && after.active
  if (wasActiveAdmin && !isActiveAdmin && !activeAdmins.some(admin => admin.id !== memberId)) {
    throw conflict({ key: 'team.errors.lastAdmin' }, 'At least one active admin is required')
  }
}

/** What an update ends before the row is written: password links, sessions, the password, provider links, MCP tokens. */
async function runSideEffects(tx: DbOrTx, memberId: string, before: TeamMemberRow, after: MemberFields, diff: MemberDiff): Promise<void> {
  const deactivated = before.active && !after.active
  // A link sent to the old address no longer sets the password (review F2).
  if (diff.email) await forgetPasswordLinks(tx, memberId)
  const becameAi = after.role === 'ai' && before.role !== 'ai'
  if (deactivated || becameAi) await endTeamSessions(tx, [memberId])
  if (becameAi) await removePassword(tx, memberId)
  // An identity provider's account was linked by the address, and an AI account never signs in (decision 0009 point 10).
  if (diff.email || becameAi) await removeProviderLinks(tx, memberId)
  if (before.role === 'ai' && after.role !== 'ai') {
    await tx.delete(apiTokens).where(and(eq(apiTokens.teamMemberId, memberId), eq(apiTokens.kind, 'mcp')))
  }
}

/** Writes the updated row, lets Better Auth's copy follow it, audits the change and announces a new address. */
async function writeMember(
  ctx: ServiceContext,
  tx: DbOrTx,
  scope: ReturnType<typeof teamScopeOf>,
  memberId: string,
  { before, after, needsRole, diff }: { before: TeamMemberRow, after: MemberFields, needsRole: boolean, diff: MemberDiff }
): Promise<TeamMember> {
  const [updated] = await tx.update(teamMembers)
    // Always later than the version read, even within its millisecond: a form read before this save must not match it.
    .set({ ...after, needsRole, updatedAt: new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1)) })
    .where(eq(teamMembers.id, memberId))
    .returning(publicTeamMemberColumns)
  // The team members counter (RS5h): deactivated is one fewer, reactivated one more, in the same transaction.
  if (before.active !== after.active) await bumpCounter(tx, USAGE_OWNER, 'team-members', after.active ? 1 : -1)
  // Better Auth's copy follows the address and name it signs in by.
  if (diff.email || diff.name) await followTeamMember(tx, memberId)
  if (before.role === 'ai' && after.role !== 'ai') await keepTeamLogin(tx, memberId)
  await recordAudit(withDb(ctx, tx), ctx, {
    action: 'team.manage',
    targetType: 'team-member',
    targetId: memberId,
    summary: `Updated teamMember ${updated!.email}`,
    meta: { changes: diff, ...scopeMeta(scope) }
  })
  // A module's own records follow the address (decision 0013 point 25).
  if (diff.email) await emitEvent(withDb(ctx, tx), 'team.member.email-changed', { type: 'team-member', id: memberId }, { from: before.email.toLowerCase(), to: after.email.toLowerCase() })
  return toTeamMember(updated!, (await withTwoFactor(tx, [memberId])).has(memberId))
}

/**
 * Updates a team member's email, name, role or active flag.
 * - Permission: `team.manage`. NOT_FOUND for unknown id. CONFLICT on duplicate email.
 * - **Never removes the last admin**: when the change demotes or deactivates an active admin, every active
 *   admin row is locked (SELECT … FOR UPDATE, in id order so concurrent calls cannot deadlock) and the others are
 *   counted; none left → CONFLICT "At least one active admin is required".
 * - An actor may not deactivate or change the role of their own account (CONFLICT) — prevents lockout.
 * - Deactivating deletes the team member's sessions; becoming `ai` also deletes sessions and removes the password;
 *   leaving `ai` revokes their `mcp` tokens.
 * - Audits `team.manage` with before/after of changed fields in meta. No change → no write, no audit.
 * - With `baseUpdatedAt` (the member as the form read it): CONFLICT `common.errors.changedMeanwhile` when someone else changed them since
 *   (concurrency pass CP1). Signing in does not count as a change (`lastLoginAt` keeps `updatedAt`).
 * - A member deactivated because their module's role went (`needsRole`) is reactivated only with a role chosen in the
 *   same request: `customRole` (null, the editor defaults, chosen on purpose) or another role than editor; VALIDATION
 *   otherwise. Choosing a role clears the mark.
 * - A module role that manages others (module roles) changes only a member whose role it manages: their role, to
 *   another it manages, and whether they are active; FORBIDDEN for anyone else, any other role and any other field.
 *   Audited with the module's name.
 */
export async function updateTeamMember(ctx: ServiceContext, id: string, input: UpdateTeamMemberInput): Promise<TeamMember> {
  const scope = teamScopeOf(ctx.actor)
  const actor = ctx.actor!
  const changes = parseInput(UpdateTeamMemberInput, input)
  const memberId = normalizeUuid(id)
  if (!memberId) {
    assertManages(scope, undefined)
    throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  }

  try {
    return await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      const { activeAdmins, before } = await loadMemberForUpdate(tx, scope, memberId, changes)
      const { after, needsRole } = await applyChanges(tx, before, changes)
      const diff = diffMember(before, after, needsRole)
      if (Object.keys(diff).length === 0) return toTeamMember(before, (await withTwoFactor(tx, [memberId])).has(memberId))
      refuseUpdate(actor.id, memberId, before, after, activeAdmins)
      await runSideEffects(tx, memberId, before, after, diff)
      return writeMember(ctx, tx, scope, memberId, { before, after, needsRole, diff })
    })
  } catch (error) {
    if (isUniqueViolation(error, 'team_members_email_unique')) throw duplicateEmail()
    throw error
  }
}

/**
 * Deletes a team member account for good (GDPR erasure; known issue 2.7).
 * - Permission: `team.manage`. NOT_FOUND for unknown id. You cannot delete yourself (CONFLICT).
 * - **Never removes the last admin**: the active admins are locked as in `updateUser`; deleting the last one is a
 *   CONFLICT.
 * - Their sessions, sign-in records, two-factor, passkeys and API tokens go with the row (on delete cascade). What
 *   they made stays: content, media and audit entries keep their work but point at no one (on delete set null);
 *   audit entries keep the name they had then, as the record of who did what.
 * - Audits `team.manage` without their name or address (the account is gone; its personal data should be too).
 * - A module role that manages others (module roles) deletes only a member whose role it manages (FORBIDDEN
 *   otherwise, an unknown member too). Audited with the module's name.
 */
export async function deleteTeamMember(ctx: ServiceContext, id: string): Promise<void> {
  const scope = teamScopeOf(ctx.actor)
  const memberId = normalizeUuid(id)
  if (!memberId) {
    assertManages(scope, undefined)
    throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  }
  if (ctx.actor!.id === memberId) throw conflict({ key: 'team.errors.ownAccountDelete' }, 'You cannot delete your own account')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const activeAdmins = await tx.select({ id: teamMembers.id }).from(teamMembers)
      .where(and(eq(teamMembers.role, 'admin'), eq(teamMembers.active, true)))
      .orderBy(asc(teamMembers.id))
      .for('update')
    const [before] = await tx.select({ role: teamMembers.role, active: teamMembers.active, customRole: teamMembers.customRole }).from(teamMembers).where(eq(teamMembers.id, memberId)).for('update')
    assertManages(scope, before)
    if (!before) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
    if (before.role === 'admin' && before.active && !activeAdmins.some(admin => admin.id !== memberId)) {
      throw conflict({ key: 'team.errors.lastAdmin' }, 'At least one active admin is required')
    }
    await tx.delete(teamMembers).where(eq(teamMembers.id, memberId))
    // The team members counter (RS5h): an active member deleted is one fewer, in the same transaction.
    if (before.active) await bumpCounter(tx, USAGE_OWNER, 'team-members', -1)
    await recordAudit(inTx, ctx, { action: 'team.manage', targetType: 'team-member', targetId: memberId, summary: `Deleted a teamMember account (${before.role})`, ...(scope.all ? {} : { meta: scopeMeta(scope) }) })
  })
}

/**
 * Changes a password.
 * - Own password (`memberId` omitted or equal to the actor): requires a correct `currentPassword`
 *   (VALIDATION on `currentPassword` otherwise). No action permission needed. Better Auth revokes the caller's
 *   other sessions and issues a fresh one for this browser; the returned headers carry its cookie. RATE_LIMITED past
 *   `PASSWORD_CHECKS` (security review S1); a wrong one is audited as a failed sign-in.
 * - Another team member's password: permission `team.manage`; `currentPassword` not required. All of their sessions end.
 * - Target must not be an ai team member (VALIDATION).
 * - Audits `team.password` without secrets.
 */
export async function changePassword(
  ctx: ServiceContext,
  auth: TeamAuth,
  input: ChangePasswordInput,
  headers: Headers
): Promise<Headers | null> {
  assertInPerson(ctx.actor)
  const actor = ctx.actor
  const { currentPassword, newPassword, memberId } = parseInput(ChangePasswordInput, input)
  // A differently-cased own id must still count as "self".
  const targetId = memberId ? memberId.toLowerCase() : actor.id
  const self = targetId === actor.id
  if (!self) assertCan(actor, 'team.manage')

  const [teamMember] = await db(ctx).select().from(teamMembers).where(eq(teamMembers.id, targetId))
  if (!teamMember) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  if (teamMember.role === 'ai') throw validation({ key: 'team.errors.aiNoPassword' }, 'AI team members cannot have a password')

  const wrongCurrent = () => validation(INVALID_INPUT, 'Invalid input', [{ path: 'currentPassword', message: 'Current password is incorrect', key: 'team.errors.currentPasswordWrong' }])
  let issued: Headers | null = null
  if (self) {
    if (!currentPassword) throw wrongCurrent()
    await countPasswordCheck(ctx, actor.id)
    try {
      issued = await changeOwnTeamPassword(auth, { currentPassword, newPassword }, headers)
    } catch (error) {
      if (!isAuthRefusal(error)) throw error
      if (isWrongPassword(error)) await passwordCheckFailed(ctx, actor.id)
      throw wrongCurrent()
    }
  } else {
    await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      // Checked again with their row held: made an AI account meanwhile, they get no password (concurrency pass CP1).
      const [held] = await tx.select({ role: teamMembers.role }).from(teamMembers).where(eq(teamMembers.id, targetId)).for('share')
      if (!held) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
      if (held.role === 'ai') throw validation({ key: 'team.errors.aiNoPassword' }, 'AI team members cannot have a password')
      await setPasswordOf(tx, targetId, newPassword)
      await forgetPasswordLinks(tx, targetId)
      await recordAudit(inTx, ctx, { action: 'team.password', targetType: 'team-member', targetId, summary: `Set password of ${teamMember.email}` })
    })
  }
  // One's own password is changed by Better Auth, on its own connection.
  if (self) await recordAuditAlone(ctx, ctx, { action: 'team.password', targetType: 'team-member', targetId, summary: 'Changed own password' })
  return issued
}

/**
 * Lists API tokens (never hashes).
 * - Permission: `tokens.read`. Admins see all tokens; order by created_at desc.
 */
export async function listApiTokens(ctx: ServiceContext): Promise<ApiToken[]> {
  assertCan(ctx.actor, 'tokens.read')
  const rows = await db(ctx).select(publicTokenColumns).from(apiTokens)
    .orderBy(desc(apiTokens.createdAt), asc(apiTokens.id))
  return rows.map(toApiToken)
}

/**
 * Creates an API token and returns the raw value **once**.
 * - Permission: `tokens.manage`. Validated with `CreateApiTokenInput`.
 * - `teamMemberId` defaults to the actor. NOT_FOUND if the team member does not exist; VALIDATION if inactive.
 * - `mcp` kind requires the target team member to have role `ai` (VALIDATION otherwise) — AI never
 *   gets a human's permissions.
 * - `expiresAt` must be in the future when set.
 * - An `automation` token (decision 0010 point 14) belongs to the caller, a team member who signed in (never the CLI),
 *   needs `expiresAt` and at least one action, each one the caller may do now (`listAutomationActions`); VALIDATION
 *   otherwise. Other kinds take no actions.
 * - raw = `generateToken('shd')`; stores `hashToken(raw)` and `prefix = raw.slice(0, 10)`.
 * - Audits `tokens.manage` "Created <kind> token <name> for <team member>".
 */
export async function createApiToken(ctx: ServiceContext, input: z.input<typeof CreateApiTokenInput>): Promise<CreatedApiToken> {
  assertCan(ctx.actor, 'tokens.manage')
  const { name, kind, teamMemberId, expiresAt, grants, actions: requested } = parseInput(CreateApiTokenInput, input)
  // A data token names its collections (decision 0010); the other kinds have none.
  if (kind === 'data') {
    const slugs = Object.keys(grants)
    if (!slugs.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'grants', message: 'Choose at least one collection', key: 'team.errors.chooseCollection' }])
    // A collection is known by its actions (registered with it), which the token's grants are checked against.
    const actions = new Set(listActions())
    const unknown = slugs.filter(slug => !actions.has(`collections.${slug}.read`) || !isDataTokenCollection(slug))
    if (unknown.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'grants', message: `Not a collection: ${unknown.join(', ')}` }])
  } else if (Object.keys(grants).length) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'grants', message: 'Only data tokens have collections', key: 'team.errors.grantsOnlyData' }])
  }
  const actions = [...new Set(requested)].sort()
  if (kind === 'automation') {
    // Its owner's own actions, chosen one by one (decision 0010 point 14).
    if (teamMemberId && teamMemberId.toLowerCase() !== ctx.actor.id.toLowerCase()) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'teamMemberId', message: 'An automation token acts as the team member who makes it', key: 'team.errors.automationOwnerOnly' }])
    if (expiresAt === null) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'expiresAt', message: 'An automation token needs an expiry date', key: 'team.errors.automationNeedsExpiry' }])
    if (!actions.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'actions', message: 'Choose at least one action', key: 'team.errors.chooseAction' }])
    const allowed = new Set(automationActionsOf(ctx.actor))
    const refused = actions.filter(action => !allowed.has(action))
    if (refused.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'actions', message: `Not allowed for an automation token: ${refused.join(', ')}` }])
  } else if (actions.length) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'actions', message: 'Only automation tokens have actions', key: 'team.errors.actionsOnlyAutomation' }])
  }
  // The CLI's system actor has no row: its id is a valid uuid that finds nothing (NOT_FOUND).
  const ownerId = teamMemberId ? teamMemberId.toLowerCase() : normalizeUuid(ctx.actor.id)
  const expires = expiresAt === null ? null : new Date(expiresAt)
  if (expires && expires.getTime() <= Date.now()) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'expiresAt', message: 'Must be in the future', key: 'team.errors.mustBeFuture' }])
  }
  const raw = generateToken('shd')

  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Held until the token is stored: a change of their role at the same moment (leaving AI drops the MCP tokens) waits
    // for it, or goes first and is what is checked (concurrency pass CP1).
    const [owner] = ownerId ? await tx.select().from(teamMembers).where(eq(teamMembers.id, ownerId)).for('share') : []
    if (!owner) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
    if (!owner.active) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'teamMemberId', message: 'Team member is inactive', key: 'team.errors.memberInactive' }])
    if (kind === 'mcp' && owner.role !== 'ai') {
      throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'kind', message: 'MCP tokens must belong to an AI account', key: 'team.errors.mcpNeedsAi' }])
    }
    const [created] = await tx.insert(apiTokens)
      .values({ teamMemberId: owner.id, name, kind, grants, actions, tokenHash: hashToken(raw), prefix: raw.slice(0, 10), expiresAt: expires })
      .returning(publicTokenColumns)
    await recordAudit(inTx, ctx, {
      action: 'tokens.manage',
      targetType: 'api_token',
      targetId: created!.id,
      summary: `Created ${kind} token ${name} for ${owner.email}`,
      meta: { teamMemberId: owner.id, kind, prefix: created!.prefix, expiresAt, ...(kind === 'data' ? { grants } : {}), ...(kind === 'automation' ? { actions } : {}) }
    })
    return { token: toApiToken(created!), raw }
  })
}

/** What `actor` may give an automation token: every action it may do now, except those that stay with people. */
function automationActionsOf(actor: Actor): string[] {
  // Only a team member who signed in: not the CLI's system actor, a module, a service or another token.
  if (actor.role !== 'admin' && actor.role !== 'editor') return []
  if (actor.token) return []
  return listActions().filter(action => mayHold('token', action) && can(actor, action as Action))
}

/**
 * The actions the caller may give an automation token they make (decision 0010 point 14): their own, now, without
 * those that stay with people (the `in-person` class). Permission: `tokens.manage`.
 */
export async function listAutomationActions(ctx: ServiceContext): Promise<string[]> {
  assertCan(ctx.actor, 'tokens.manage')
  return automationActionsOf(ctx.actor)
}

/**
 * Revokes (deletes) an API token.
 * - Permission: `tokens.manage`. NOT_FOUND for unknown id.
 * - FORBIDDEN for a program's token: revoking the program on the Programs screen revokes it (decision 0006 point 2).
 * - Audits `tokens.manage` "Revoked token <name>".
 */
export async function revokeApiToken(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'tokens.manage')
  const tokenId = normalizeUuid(id)
  if (!tokenId) throw notFound({ key: 'team.errors.tokenNotFound' }, 'Token not found')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [found] = await tx.select({ kind: apiTokens.kind }).from(apiTokens).where(eq(apiTokens.id, tokenId))
    if (found?.kind === 'program') throw forbidden({ key: 'team.errors.programToken' }, 'A program\'s token is revoked with its program, on the Programs screen')
    const [deleted] = await tx.delete(apiTokens).where(eq(apiTokens.id, tokenId)).returning(publicTokenColumns)
    if (!deleted) throw notFound({ key: 'team.errors.tokenNotFound' }, 'Token not found')
    await recordAudit(inTx, ctx, {
      action: 'tokens.manage',
      targetType: 'api_token',
      targetId: deleted.id,
      summary: `Revoked token ${deleted.name}`,
      meta: { teamMemberId: deleted.teamMemberId, kind: deleted.kind, prefix: deleted.prefix }
    })
  })
}
