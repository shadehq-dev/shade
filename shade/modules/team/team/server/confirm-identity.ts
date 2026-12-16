import type { ServiceContext } from '../../../../kernel/context.ts'
import { unauthorized } from '../../../../kernel/errors.ts'
import { assertInPerson } from '../../../../kernel/permissions.ts'
import { checkTeamCode, checkTeamPassword, confirmTeamPasskey, isAuthRefusal, readTeamSession, teamPasskeyOptions, type TeamAuth } from './auth-loader.ts'
import { secondFactorsOf } from './auth-store.ts'

// The second factors a member set up are the auth store's (Better Auth's tables).
export { secondFactorsOf }

/*
 * Signing in again for one step that needs it (decision 0010; the module approval flow of decision 0011 point 6): the
 * signed-in team member gives their password and a second factor, a two-factor (or backup) code or a passkey, never the
 * password alone. Nothing here makes or changes a session: it only answers whether the person at this session is the
 * team member, now.
 */

/**
 * The id of the session the request came with, when it is the signed-in team member's; else UNAUTHORIZED. FORBIDDEN
 * for an automation token (decision 0010 point 14): signing in again is a person's.
 */
export async function currentSessionId(ctx: ServiceContext, auth: TeamAuth, headers: Headers): Promise<string> {
  assertInPerson(ctx.actor)
  const { session } = await readTeamSession(auth, headers)
  if (!session || session.memberId !== ctx.actor.id) throw unauthorized()
  return session.id
}

/**
 * The options for a passkey confirmation (WebAuthn `navigator.credentials.get`), limited to the team member's own
 * passkeys, with the challenge cookie the response must carry. UNAUTHORIZED without a session.
 */
export async function passkeyConfirmationOptions(ctx: ServiceContext, auth: TeamAuth, headers: Headers): Promise<{ value: unknown, headers: Headers }> {
  await currentSessionId(ctx, auth, headers)
  return teamPasskeyOptions(auth, headers)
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
  const factors = await secondFactorsOf(ctx, memberId)
  if (input.code !== undefined && !factors.twoFactor) return null
  if (input.passkey !== undefined && !factors.passkey) return null
  try {
    await checkTeamPassword(auth, input.password, headers)
  } catch (error) {
    if (isAuthRefusal(error)) return null
    throw error
  }
  if (input.passkey !== undefined) {
    const confirmed = await confirmTeamPasskey(auth, memberId, input.passkey, headers)
    return confirmed ? { sessionId, by: 'passkey' } : null
  }
  const code = input.code!.trim()
  const totp = /^\d{6}$/.test(code)
  try {
    await checkTeamCode(auth, { code, backup: !totp }, headers, false)
  } catch (error) {
    if (isAuthRefusal(error)) return null
    throw error
  }
  return { sessionId, by: totp ? 'two-factor' : 'backup-code' }
}
