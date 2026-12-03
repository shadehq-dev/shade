import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { ShadeError } from '../../../kernel/errors.ts'
import { hitRateLimit } from '../../../kernel/protection/protection.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { recordRefusal } from '../../audit/server/index.ts'
import { db } from './data.ts'

/**
 * Tries at the account steps that check the signed-in member's password (allowing a passkey, turning two-factor on or
 * off, changing the password or the email), per member in 15 minutes, all five together (security review S1). A
 * session alone, a stolen cookie, must not become a way to guess the password; Better Auth's own limiter doesn't count
 * calls made through `auth.api`. As when signing in again (`AUDIT_EXPORT_ATTEMPTS`), every try counts, right or wrong.
 */
const PASSWORD_CHECKS = { limit: 5, windowMs: 15 * 60_000 } as const

/** Counts one password check for the member, before it is made; RATE_LIMITED past `PASSWORD_CHECKS`, as signing in again. */
export async function countPasswordCheck(ctx: ServiceContext, memberId: string): Promise<void> {
  const attempt = await hitRateLimit(ctx.counters, `team.password-check:${memberId}`, PASSWORD_CHECKS.limit, PASSWORD_CHECKS.windowMs)
  if (!attempt.allowed) throw new ShadeError('RATE_LIMITED', 'Too many attempts to sign in again. Try again in a quarter of an hour.')
}

/**
 * Audits a wrong password at one of those steps as a failed sign-in (`team.login-failed`, method `password-check`), by the
 * member, with their address, so the failed sign-ins' alert rule counts it too (`recordRefusal`, every one; the refusal
 * stands when it cannot be recorded).
 */
export async function passwordCheckFailed(ctx: ServiceContext, memberId: string): Promise<void> {
  const [member] = await db(ctx).select({ email: teamMembers.email }).from(teamMembers).where(eq(teamMembers.id, memberId))
  await recordRefusal({ db: db(ctx) }, {
    kind: 'sign-in',
    via: ctx.via,
    actor: ctx.actor,
    subject: 'password-check',
    windowMs: null,
    action: 'team.login-failed',
    targetType: 'team-member',
    targetId: memberId,
    summary: 'Wrong password on the account page',
    meta: { email: member?.email ?? null, ipHash: null, method: 'password-check' }
  })
}
