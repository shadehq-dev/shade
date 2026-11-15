import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { unauthorized } from '../../../kernel/errors.ts'
import { assertInPerson } from '../../../kernel/permissions.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { confirmWithPasskey, isAuthRefusal, type TeamAuth } from './auth-loader.ts'
import { authPasskeys, authTwoFactors } from './team.sql.ts'

/*
 * Signing in again for one step that needs it (decision 0006; the plugin approval flow of decision 0007 point 6): the
 * signed-in team member gives their password and a second factor, a two-factor (or backup) code or a passkey, never the
 * password alone. Nothing here makes or changes a session: it only answers whether the person at this session is the
 * team member, now.
 */

/** The second factors a team member has set up: two-factor confirmed in an app, and passkeys. */
export async function secondFactorsOf(db: DbOrTx, memberId: string): Promise<{ twoFactor: boolean, passkey: boolean }> {
  const [member] = await db.select({ twoFactorEnabled: teamMembers.twoFactorEnabled }).from(teamMembers).where(eq(teamMembers.id, memberId))
  const [app] = await db.select({ id: authTwoFactors.id }).from(authTwoFactors).where(and(eq(authTwoFactors.userId, memberId), eq(authTwoFactors.verified, true))).limit(1)
  const [key] = await db.select({ id: authPasskeys.id }).from(authPasskeys).where(eq(authPasskeys.userId, memberId)).limit(1)
  return { twoFactor: !!member?.twoFactorEnabled && !!app, passkey: !!key }
}

/**
 * The id of the session the request came with, when it is the signed-in team member's; else UNAUTHORIZED. FORBIDDEN
 * for an automation token (decision 0006 point 12): signing in again is a person's.
 */
export async function currentSessionId(ctx: ServiceContext, auth: TeamAuth, headers: Headers): Promise<string> {
  assertInPerson(ctx.actor)
  const session = await auth.api.getSession({ headers, query: { disableRefresh: true } })
  if (!session || session.user.id !== ctx.actor.id) throw unauthorized()
  return session.session.id
}

/**
 * The options for a passkey confirmation (WebAuthn `navigator.credentials.get`), limited to the team member's own
 * passkeys, with the challenge cookie the response must carry. UNAUTHORIZED without a session.
 */
export async function passkeyConfirmationOptions(ctx: ServiceContext, auth: TeamAuth, headers: Headers): Promise<{ value: unknown, headers: Headers }> {
  await currentSessionId(ctx, auth, headers)
  const result = await auth.api.generatePasskeyAuthenticationOptions({ headers, returnHeaders: true })
  return { value: result.response, headers: result.headers }
}

/** What confirming takes: the password with a code, or the password with a passkey assertion. */
export interface ConfirmIdentityInput {
  password: string
  /** A TOTP code (6 digits) or a backup code. */
  code?: string
  /** A passkey assertion as the browser gives it (`PublicKeyCredential` as JSON), for `passkeyConfirmationOptions`. */
  passkey?: Record<string, unknown>
}

/** How the second factor was given. */
export type ConfirmedBy = 'two-factor' | 'backup-code' | 'passkey'

/**
 * Whether the person at this session is the signed-in team member, now: their password and a second factor they set
 * up. The password alone, or a second factor they didn't set up, is never enough. Returns the session's id and how the
 * second factor was given, or null when either part is wrong (it never says which). The password is checked first, so a
 * wrong one spends no backup code. A backup code is used up, as at sign-in. UNAUTHORIZED without a session that is the
 * team member's.
 */
export async function confirmIdentity(ctx: ServiceContext, auth: TeamAuth, headers: Headers, input: ConfirmIdentityInput): Promise<{ sessionId: string, by: ConfirmedBy } | null> {
  const sessionId = await currentSessionId(ctx, auth, headers)
  const memberId = ctx.actor!.id
  if ((input.code === undefined) === (input.passkey === undefined)) return null
  const factors = await secondFactorsOf(ctx.db, memberId)
  if (input.code !== undefined && !factors.twoFactor) return null
  if (input.passkey !== undefined && !factors.passkey) return null
  try {
    await auth.api.verifyPassword({ body: { password: input.password }, headers })
  } catch (error) {
    if (isAuthRefusal(error)) return null
    throw error
  }
  if (input.passkey !== undefined) {
    // Better Auth checks its shape (`verifyAuthenticationResponse`); anything else is no assertion. Kept: its type is
    // WebAuthn's JSON from a package core doesn't depend on, and parsing it here again would duplicate that check.
    const response = input.passkey as unknown as NonNullable<Parameters<TeamAuth['api']['verifyPasskeyAuthentication']>[0]>['body']['response']
    const confirmed = await confirmWithPasskey(memberId, () => auth.api.verifyPasskeyAuthentication({ body: { response }, headers }))
    return confirmed ? { sessionId, by: 'passkey' } : null
  }
  const code = input.code!.trim()
  const totp = /^\d{6}$/.test(code)
  try {
    if (totp) await auth.api.verifyTOTP({ body: { code }, headers })
    else await auth.api.verifyBackupCode({ body: { code, disableSession: true }, headers })
  } catch (error) {
    if (isAuthRefusal(error)) return null
    throw error
  }
  return { sessionId, by: totp ? 'two-factor' : 'backup-code' }
}
