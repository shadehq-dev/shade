import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, like, ne } from 'drizzle-orm'
import { inTransaction, systemContext, withDb, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertInPerson } from '../../../kernel/permissions.ts'
import { isUniqueViolation, normalizeUuid } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { composeEmail, isEmailConfigured, sendEmail } from '../../email/server/index.ts'
import { emitEvent } from '../../events/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { ConfirmEmailChangeInput, ForgotPasswordInput, RequestEmailChangeInput, ResetPasswordInput } from '../shared/auth.ts'
import { verifyPassword } from './crypto.ts'
import { countPasswordCheck, passwordCheckFailed, setPasswordOf } from './passwords.ts'
import './events.ts'
import { authAccounts, authVerifications } from './team.sql.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { assertManages, scopeMeta, teamScopeOf } from './scope.ts'
import { log } from '../../../kernel/log.ts'

/*
 * Links for editors. Password links (known issue 3.5): "forgot your password" and invitations. Both email a one-time link to
 * `/reset-password?token=…` on the admin. The token is random; only its SHA-256 is stored (in Better Auth's
 * `auth_verifications` table, under our own `shade-password:` prefix), with the user's id and an expiry. Using a
 * link sets the password the same way an admin's "Set password" does (every session ends) and removes all of the
 * user's links. Email links (decision 17): changing one's own email, confirmed from the new address
 * (`/confirm-email?token=…`, under the `shade-email:` prefix, the new address stored with the user's id).
 */

const PREFIX = 'shade-password:'
const EMAIL_PREFIX = 'shade-email:'
const EMAIL_MS = 24 * 60 * 60 * 1000
const RESET_MS = 60 * 60 * 1000
const INVITE_MS = 7 * 24 * 60 * 60 * 1000

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Stores a password link for `user`, only while the member still has the address it goes to and can sign in: with
 * their row held (FOR SHARE), so an email change waits for it and then forgets it (`forgetPasswordLinks`), or goes first
 * and no link is made (concurrency pass CP1). Null when no link was made.
 */
async function issueLink(ctx: ServiceContext, user: { id: string, email: string }, validForMs: number): Promise<string | null> {
  const token = randomBytes(32).toString('base64url')
  const issued = await ctx.db.transaction(async (tx) => {
    const [still] = await tx.select({ id: teamMembers.id }).from(teamMembers)
      .where(and(eq(teamMembers.id, user.id), eq(teamMembers.email, user.email), eq(teamMembers.active, true), ne(teamMembers.role, 'ai')))
      .for('share')
    if (!still) return false
    await tx.insert(authVerifications).values({ identifier: `${PREFIX}${hashOf(token)}`, value: user.id, expiresAt: new Date(Date.now() + validForMs) })
    return true
  })
  return issued ? `${(ctx.adminUrl ?? '').replace(/\/+$/, '')}/reset-password?token=${token}` : null
}

/** The member's row, held (FOR SHARE) until the transaction ends, while they are active and not an AI account. */
async function holdActiveMember(tx: DbOrTx, userId: string): Promise<boolean> {
  const [held] = await tx.select({ id: teamMembers.id }).from(teamMembers)
    .where(and(eq(teamMembers.id, userId), eq(teamMembers.active, true), ne(teamMembers.role, 'ai')))
    .for('share')
  return !!held
}

/** What an editor's email is written with: their admin language, else the site's default, and the site's name. */
async function wordsFor(ctx: ServiceContext, locale: string | null) {
  const site = await readSiteSettings(ctx.db)
  return { language: locale ?? site.languages.default, siteName: site.siteName }
}

/**
 * "Forgot your password": emails a reset link to an active editor or admin with this address. **Public.** Always
 * answers the same, so it never tells whether an account exists; AI users, inactive users and unknown addresses get
 * nothing. Rate limited by the route. Audited (`team.password`) when a link was sent.
 */
export async function requestPasswordReset(ctx: ServiceContext, input: ForgotPasswordInput): Promise<{ ok: true }> {
  const { email } = parseInput(ForgotPasswordInput, input)
  const [user] = await ctx.db.select().from(teamMembers).where(eq(teamMembers.email, email))
  if (!user || !user.active || user.role === 'ai' || !await isEmailConfigured(ctx.db)) return { ok: true }
  const url = await issueLink(ctx, user, RESET_MS)
  // The address changed meanwhile, or they can no longer sign in: nothing goes, as for an unknown address.
  if (!url) return { ok: true }
  const { language, siteName } = await wordsFor(ctx, user.locale)
  try {
    const mail = await composeEmail(ctx.db, 'team.password-reset', language, { name: user.name, siteName, link: url })
    await sendEmail(systemContext(ctx, 'password-reset', ctx.via), { to: [user.email], ...mail }, { source: 'password-reset', link: true })
  } catch (error) {
    log.error('the password reset email could not be sent', { error })
  }
  await recordAudit(ctx.db, { actor: { id: user.id, role: user.role, name: user.name }, via: ctx.via }, { action: 'team.password', targetType: 'team-member', targetId: user.id, summary: 'Asked for a password reset link' })
  return { ok: true }
}

/**
 * Emails an invitation: a link to choose a password, valid for seven days. Permission `team.manage`, or a plugin
 * role that manages the member's role (plugin roles; FORBIDDEN for anyone else). Not for AI users or inactive users
 * (VALIDATION); CONFLICT when email is not set up, when the member's address or state changed while the link was
 * made, and when the mail did not go (a link mail is never kept to try again). Audited once it went.
 */
export async function sendInvitation(ctx: ServiceContext, id: string): Promise<{ ok: true }> {
  const scope = teamScopeOf(ctx.actor)
  const userId = normalizeUuid(id)
  const [user] = userId ? await ctx.db.select().from(teamMembers).where(eq(teamMembers.id, userId)) : []
  assertManages(scope, user)
  if (!user) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  if (user.role === 'ai' || !user.active) throw validation({ key: 'team.errors.inviteInactive' }, 'Only active editors and admins can be invited')
  if (!await isEmailConfigured(ctx.db)) throw conflict({ key: 'team.errors.setUpEmail' }, 'Set up email first')
  const url = await issueLink(ctx, user, INVITE_MS)
  // Changed meanwhile (another address, or no longer active): sent again, it goes to who they are now.
  if (!url) throw conflict({ key: 'team.errors.invitationNotSent' }, 'The invitation could not be sent: try again in a moment')
  const { language, siteName } = await wordsFor(ctx, user.locale)
  const mail = await composeEmail(ctx.db, 'team.invite', language, { name: user.name, siteName, link: url })
  const result = await sendEmail(systemContext(ctx, 'invitation', ctx.via), { to: [user.email], ...mail }, { source: 'invitation', link: true })
  if (!result.sent.length) throw conflict({ key: 'team.errors.invitationNotSent' }, 'The invitation could not be sent: try again in a moment')
  await recordAudit(ctx.db, ctx, { action: 'team.manage', targetType: 'team-member', targetId: user.id, summary: `Invited ${user.email}`, ...(scope.all ? {} : { meta: scopeMeta(scope) }) })
  return { ok: true }
}

/**
 * Forgets a member's password links (invitations and resets), in the caller's transaction: once their address changed,
 * a link sent to the old mailbox must not set the password (review F2), nor once an admin set it.
 */
export async function forgetPasswordLinks(tx: DbOrTx, userId: string): Promise<void> {
  await tx.delete(authVerifications).where(and(like(authVerifications.identifier, `${PREFIX}%`), eq(authVerifications.value, userId)))
}

/**
 * Sets a password with an emailed link. **Public**: the token is the proof. VALIDATION when the link is unknown,
 * used or expired, or the user can no longer sign in. Every session of the user ends, and all their links are
 * removed. Audited as `team.password` by the user.
 */
export async function resetPasswordWithLink(ctx: ServiceContext, input: ResetPasswordInput): Promise<{ ok: true }> {
  const { token, newPassword } = parseInput(ResetPasswordInput, input)
  const invalid = () => validation(INVALID_INPUT, 'Invalid input', [{ path: 'token', message: 'This link is invalid or has expired', key: 'team.errors.linkInvalid' }])
  const [link] = await ctx.db.select().from(authVerifications)
    .where(and(eq(authVerifications.identifier, `${PREFIX}${hashOf(token)}`), gt(authVerifications.expiresAt, new Date())))
  if (!link) throw invalid()
  const [user] = await ctx.db.select().from(teamMembers).where(eq(teamMembers.id, link.value))
  if (!user || !user.active || user.role === 'ai') throw invalid()
  await ctx.db.transaction(async (tx) => {
    // Checked again with their row held: made an AI account or deactivated meanwhile, they get no password (CP1).
    if (!await holdActiveMember(tx, user.id)) throw invalid()
    // One use: this link and any other of theirs go.
    const removed = await tx.delete(authVerifications).where(and(like(authVerifications.identifier, `${PREFIX}%`), eq(authVerifications.value, user.id))).returning({ id: authVerifications.id })
    if (!removed.some(row => row.id === link.id)) throw invalid()
    await setPasswordOf(tx, user.id, newPassword)
    await recordAudit(tx, { actor: { id: user.id, role: user.role, name: user.name }, via: ctx.via }, { action: 'team.password', targetType: 'team-member', targetId: user.id, summary: 'Set own password with an emailed link' })
  })
  return { ok: true }
}

/**
 * Asks to change the signed-in user's own email (decision 17): checks the current password, then emails a link to
 * the new address (valid for a day, once) and a notice to the old one. The email changes only when the link is used
 * (`confirmEmailChange`). VALIDATION for a wrong password (audited as a failed sign-in) or the same address; CONFLICT when
 * the address is taken or email is not set up; RATE_LIMITED past `PASSWORD_CHECKS` (security review S1). Audited as `team.update`.
 */
export async function requestEmailChange(ctx: ServiceContext, input: RequestEmailChangeInput): Promise<{ ok: true }> {
  assertInPerson(ctx.actor)
  const { email, currentPassword } = parseInput(RequestEmailChangeInput, input)
  const userId = normalizeUuid(ctx.actor.id)
  const [user] = userId ? await ctx.db.select().from(teamMembers).where(eq(teamMembers.id, userId)) : []
  if (!user || !user.active || user.role === 'ai') throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  await countPasswordCheck(ctx, user.id)
  const [account] = await ctx.db.select({ password: authAccounts.password }).from(authAccounts)
    .where(and(eq(authAccounts.userId, user.id), eq(authAccounts.providerId, 'credential')))
  if (!account?.password || !await verifyPassword(currentPassword, account.password)) {
    await passwordCheckFailed(ctx, user.id)
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'currentPassword', message: 'Current password is incorrect', key: 'team.errors.currentPasswordWrong' }])
  }
  if (email === user.email) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'email', message: 'This is already your email address', key: 'team.errors.sameEmail' }])
  const [taken] = await ctx.db.select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.email, email))
  if (taken) throw conflict({ key: 'team.errors.emailTaken' }, 'A team member with this email already exists')
  if (!await isEmailConfigured(ctx.db)) throw conflict({ key: 'team.errors.setUpEmail' }, 'Set up email first')

  const token = randomBytes(32).toString('base64url')
  await ctx.db.insert(authVerifications).values({ identifier: `${EMAIL_PREFIX}${hashOf(token)}`, value: JSON.stringify({ userId: user.id, email }), expiresAt: new Date(Date.now() + EMAIL_MS) })
  const url = `${(ctx.adminUrl ?? '').replace(/\/+$/, '')}/confirm-email?token=${token}`
  const { language, siteName } = await wordsFor(ctx, user.locale)
  await sendEmail(systemContext(ctx, 'email-change', ctx.via), { to: [email], ...await composeEmail(ctx.db, 'team.email-change', language, { name: user.name, siteName, link: url }) }, { source: 'email-change', link: true })
  try {
    await sendEmail(systemContext(ctx, 'email-change', ctx.via), { to: [user.email], ...await composeEmail(ctx.db, 'team.email-change-notice', language, { name: user.name, siteName, newEmail: email }) }, { source: 'email-change' })
  } catch (error) {
    log.error('the email change notice could not be sent', { error })
  }
  await recordAudit(ctx.db, ctx, { action: 'team.update', targetType: 'team-member', targetId: user.id, summary: `Asked to change their email to ${email}` })
  return { ok: true }
}

/**
 * Confirms an email change with the emailed link. **Public**: the token is the proof. VALIDATION when the link is
 * unknown, used or expired, or the user can no longer sign in; CONFLICT when the address was taken meanwhile. The
 * user's other email links go too. Audited as `team.update` by the user.
 */
export async function confirmEmailChange(ctx: ServiceContext, input: ConfirmEmailChangeInput): Promise<{ email: string }> {
  const { token } = parseInput(ConfirmEmailChangeInput, input)
  const invalid = () => validation(INVALID_INPUT, 'Invalid input', [{ path: 'token', message: 'This link is invalid or has expired', key: 'team.errors.linkInvalid' }])
  const [link] = await ctx.db.select().from(authVerifications)
    .where(and(eq(authVerifications.identifier, `${EMAIL_PREFIX}${hashOf(token)}`), gt(authVerifications.expiresAt, new Date())))
  if (!link) throw invalid()
  const { userId, email } = JSON.parse(link.value) as { userId: string, email: string }
  const [user] = await ctx.db.select().from(teamMembers).where(eq(teamMembers.id, userId))
  if (!user || !user.active || user.role === 'ai') throw invalid()
  try {
    await inTransaction(ctx, async ({ db: tx }) => {
      // Their row first: a password link being issued to the old address is waited for, and then forgotten below (CP1).
      await tx.select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.id, user.id)).for('update')
      const removed = await tx.delete(authVerifications)
        .where(and(like(authVerifications.identifier, `${EMAIL_PREFIX}%`), like(authVerifications.value, `%"userId":"${user.id}"%`)))
        .returning({ id: authVerifications.id })
      if (!removed.some(row => row.id === link.id)) throw invalid()
      await forgetPasswordLinks(tx, user.id)
      await tx.update(teamMembers).set({ email, emailVerified: true }).where(eq(teamMembers.id, user.id))
      await emitEvent(withDb(ctx, tx), 'team.member.email-changed', { type: 'team-member', id: user.id }, { from: user.email.toLowerCase(), to: email.toLowerCase() })
      await recordAudit(tx, { actor: { id: user.id, role: user.role, name: user.name }, via: ctx.via }, { action: 'team.update', targetType: 'team-member', targetId: user.id, summary: `Changed their email from ${user.email} to ${email}`, meta: { from: user.email, to: email } })
    })
  } catch (error) {
    if (isUniqueViolation(error, 'team_members_email_unique')) throw conflict({ key: 'team.errors.emailTaken' }, 'A team member with this email already exists')
    throw error
  }
  return { email }
}
