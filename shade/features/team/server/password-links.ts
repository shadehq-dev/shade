import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, ne } from 'drizzle-orm'
import { inTransaction, systemContext, withDb, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertInPerson } from '../../../kernel/permissions.ts'
import { isUniqueViolation, normalizeUuid } from '../../../kernel/service-helpers.ts'
import { recordAudit, recordAuditAlone } from '../../audit/server/index.ts'
import { composeEmail, isEmailConfigured, sendEmail } from '../../email/server/index.ts'
import { emitEvent } from '../../../kernel/events/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { ConfirmEmailChangeInput, ForgotPasswordInput, RequestEmailChangeInput, ResetPasswordInput } from '../shared/auth.ts'
import { verifyPassword } from '../../../kernel/passwords.ts'
import { countPasswordCheck, passwordCheckFailed } from './passwords.ts'
import { followTeamMember, passwordHashOf, removeProviderLinks, setPasswordOf } from './auth-store.ts'
import './events.ts'
import { teamLinks } from './team.sql.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { assertManages, scopeMeta, teamScopeOf } from './scope.ts'
import { log } from '../../../kernel/log.ts'
import { db } from './data.ts'

/*
 * Links for editors. Password links (known issue 3.5): "forgot your password" and invitations. Both email a one-time link to
 * `/reset-password?token=…` on the admin. The token is random; only its SHA-256 is stored (in SHADE's own `team_links`,
 * kind `password`), with the member's id and an expiry. Using a link sets the password the same way an admin's "Set
 * password" does (every session ends) and removes all of the member's links. Email links (decision 17): changing one's
 * own email, confirmed from the new address (`/confirm-email?token=…`, kind `email`, with the new address).
 */

const EMAIL_MS = 24 * 60 * 60 * 1000
const RESET_MS = 60 * 60 * 1000
const INVITE_MS = 7 * 24 * 60 * 60 * 1000

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Stores a password link for `team member`, only while the member still has the address it goes to and can sign in: with
 * their row held (FOR SHARE), so an email change waits for it and then forgets it (`forgetPasswordLinks`), or goes first
 * and no link is made (concurrency pass CP1). Null when no link was made.
 */
async function issueLink(ctx: ServiceContext, teamMember: { id: string, email: string }, validForMs: number): Promise<string | null> {
  const token = randomBytes(32).toString('base64url')
  const issued = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [still] = await tx.select({ id: teamMembers.id }).from(teamMembers)
      .where(and(eq(teamMembers.id, teamMember.id), eq(teamMembers.email, teamMember.email), eq(teamMembers.active, true), ne(teamMembers.role, 'ai')))
      .for('share')
    if (!still) return false
    await tx.insert(teamLinks).values({ kind: 'password', key: hashOf(token), memberId: teamMember.id, expiresAt: new Date(Date.now() + validForMs) })
    return true
  })
  return issued ? `${(ctx.adminUrl ?? '').replace(/\/+$/, '')}/reset-password?token=${token}` : null
}

/** The member's row, held (FOR SHARE) until the transaction ends, while they are active and not an AI account. */
async function holdActiveMember(tx: DbOrTx, memberId: string): Promise<boolean> {
  const [held] = await tx.select({ id: teamMembers.id }).from(teamMembers)
    .where(and(eq(teamMembers.id, memberId), eq(teamMembers.active, true), ne(teamMembers.role, 'ai')))
    .for('share')
  return !!held
}

/** What an editor's email is written with: their admin language, else the site's default, and the site's name. */
async function wordsFor(ctx: ServiceContext, locale: string | null) {
  const site = await readSiteSettings(ctx)
  return { language: locale ?? site.languages.default, siteName: site.siteName }
}

/**
 * "Forgot your password": emails a reset link to an active editor or admin with this address. **Public.** Always
 * answers the same, so it never tells whether an account exists; AI team members, inactive team members and unknown addresses get
 * nothing. Rate limited by the route. Audited (`team.password`) when a link was sent.
 */
export async function requestPasswordReset(ctx: ServiceContext, input: ForgotPasswordInput): Promise<{ ok: true }> {
  const { email } = parseInput(ForgotPasswordInput, input)
  const [teamMember] = await db(ctx).select().from(teamMembers).where(eq(teamMembers.email, email))
  if (!teamMember || !teamMember.active || teamMember.role === 'ai' || !await isEmailConfigured(ctx)) return { ok: true }
  // SHADE_OIDC_REQUIRED: only admins have a password to reset (decision 0009 point 10); the answer stays the same.
  if (ctx.teamOidcRequired && teamMember.role !== 'admin') return { ok: true }
  const url = await issueLink(ctx, teamMember, RESET_MS)
  // The address changed meanwhile, or they can no longer sign in: nothing goes, as for an unknown address.
  if (!url) return { ok: true }
  const { language, siteName } = await wordsFor(ctx, teamMember.locale)
  try {
    const mail = await composeEmail(ctx, 'team.password-reset', language, { name: teamMember.name, siteName, link: url })
    await sendEmail(systemContext(ctx, 'password-reset', ctx.via), { to: [teamMember.email], ...mail }, { source: 'password-reset', link: true })
  } catch (error) {
    log.error('the password reset email could not be sent', { error })
  }
  await recordAuditAlone(ctx, { actor: { id: teamMember.id, role: teamMember.role, name: teamMember.name }, via: ctx.via }, { action: 'team.password', targetType: 'team-member', targetId: teamMember.id, summary: 'Asked for a password reset link' })
  return { ok: true }
}

/**
 * SHADE_OIDC_REQUIRED (decision 0009 point 10): team members other than admins sign in through the identity provider
 * only, so they need no invitation to choose a password; they sign in there as soon as they exist.
 */
export const invitationThroughProvider = (required: boolean | undefined, role: string) => !!required && role !== 'admin'

/**
 * Emails an invitation: a link to choose a password, valid for seven days. Permission `team.manage`, or a module
 * role that manages the member's role (module roles; FORBIDDEN for anyone else). Not for AI team members or inactive team members
 * (VALIDATION); CONFLICT when email is not set up, when the member's address or state changed while the link was
 * made, and when the mail did not go (a link mail is never kept to try again). Audited once it went.
 */
export async function sendInvitation(ctx: ServiceContext, id: string): Promise<{ ok: true }> {
  const scope = teamScopeOf(ctx.actor)
  const memberId = normalizeUuid(id)
  const [teamMember] = memberId ? await db(ctx).select().from(teamMembers).where(eq(teamMembers.id, memberId)) : []
  assertManages(scope, teamMember)
  if (!teamMember) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  if (teamMember.role === 'ai' || !teamMember.active) throw validation({ key: 'team.errors.inviteInactive' }, 'Only active editors and admins can be invited')
  if (invitationThroughProvider(ctx.teamOidcRequired, teamMember.role)) throw conflict({ key: 'team.errors.inviteThroughProvider' }, 'This team member signs in through the identity provider: no invitation is needed')
  if (!await isEmailConfigured(ctx)) throw conflict({ key: 'team.errors.setUpEmail' }, 'Set up email first')
  const url = await issueLink(ctx, teamMember, INVITE_MS)
  // Changed meanwhile (another address, or no longer active): sent again, it goes to who they are now.
  if (!url) throw conflict({ key: 'team.errors.invitationNotSent' }, 'The invitation could not be sent: try again in a moment')
  const { language, siteName } = await wordsFor(ctx, teamMember.locale)
  const mail = await composeEmail(ctx, 'team.invite', language, { name: teamMember.name, siteName, link: url })
  const result = await sendEmail(systemContext(ctx, 'invitation', ctx.via), { to: [teamMember.email], ...mail }, { source: 'invitation', link: true })
  if (!result.sent.length) throw conflict({ key: 'team.errors.invitationNotSent' }, 'The invitation could not be sent: try again in a moment')
  await recordAuditAlone(ctx, ctx, { action: 'team.manage', targetType: 'team-member', targetId: teamMember.id, summary: `Invited ${teamMember.email}`, ...(scope.all ? {} : { meta: scopeMeta(scope) }) })
  return { ok: true }
}

/**
 * Forgets a member's password links (invitations and resets), in the caller's transaction: once their address changed,
 * a link sent to the old mailbox must not set the password (review F2), nor once an admin set it.
 */
export async function forgetPasswordLinks(tx: DbOrTx, memberId: string): Promise<void> {
  await tx.delete(teamLinks).where(and(eq(teamLinks.kind, 'password'), eq(teamLinks.memberId, memberId)))
}

/**
 * Sets a password with an emailed link. **Public**: the token is the proof. VALIDATION when the link is unknown,
 * used or expired, or the team member can no longer sign in. Every session of the team member ends, and all their links are
 * removed. Audited as `team.password` by the team member.
 */
export async function resetPasswordWithLink(ctx: ServiceContext, input: ResetPasswordInput): Promise<{ ok: true }> {
  const { token, newPassword } = parseInput(ResetPasswordInput, input)
  const invalid = () => validation(INVALID_INPUT, 'Invalid input', [{ path: 'token', message: 'This link is invalid or has expired', key: 'team.errors.linkInvalid' }])
  const [link] = await db(ctx).select().from(teamLinks)
    .where(and(eq(teamLinks.kind, 'password'), eq(teamLinks.key, hashOf(token)), gt(teamLinks.expiresAt, new Date())))
  if (!link) throw invalid()
  const [teamMember] = await db(ctx).select().from(teamMembers).where(eq(teamMembers.id, link.memberId))
  if (!teamMember || !teamMember.active || teamMember.role === 'ai') throw invalid()
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Checked again with their row held: made an AI account or deactivated meanwhile, they get no password (CP1).
    if (!await holdActiveMember(tx, teamMember.id)) throw invalid()
    // One use: this link and any other of theirs go.
    const removed = await tx.delete(teamLinks).where(and(eq(teamLinks.kind, 'password'), eq(teamLinks.memberId, teamMember.id))).returning({ id: teamLinks.id })
    if (!removed.some(row => row.id === link.id)) throw invalid()
    await setPasswordOf(tx, teamMember.id, newPassword)
    await recordAudit(inTx, { actor: { id: teamMember.id, role: teamMember.role, name: teamMember.name }, via: ctx.via }, { action: 'team.password', targetType: 'team-member', targetId: teamMember.id, summary: 'Set own password with an emailed link' })
  })
  return { ok: true }
}

/**
 * Asks to change the signed-in team member's own email (decision 17): checks the current password, then emails a link to
 * the new address (valid for a day, once) and a notice to the old one. The email changes only when the link is used
 * (`confirmEmailChange`). VALIDATION for a wrong password (audited as a failed sign-in) or the same address; CONFLICT when
 * the address is taken or email is not set up; RATE_LIMITED past `PASSWORD_CHECKS` (security review S1). Audited as `team.update`.
 */
export async function requestEmailChange(ctx: ServiceContext, input: RequestEmailChangeInput): Promise<{ ok: true }> {
  assertInPerson(ctx.actor)
  const { email, currentPassword } = parseInput(RequestEmailChangeInput, input)
  const memberId = normalizeUuid(ctx.actor.id)
  const [teamMember] = memberId ? await db(ctx).select().from(teamMembers).where(eq(teamMembers.id, memberId)) : []
  if (!teamMember || !teamMember.active || teamMember.role === 'ai') throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  await countPasswordCheck(ctx, teamMember.id)
  const hash = await passwordHashOf(db(ctx), teamMember.id)
  if (!hash || !await verifyPassword(currentPassword, hash)) {
    await passwordCheckFailed(ctx, teamMember.id)
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'currentPassword', message: 'Current password is incorrect', key: 'team.errors.currentPasswordWrong' }])
  }
  if (email === teamMember.email) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'email', message: 'This is already your email address', key: 'team.errors.sameEmail' }])
  const [taken] = await db(ctx).select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.email, email))
  if (taken) throw conflict({ key: 'team.errors.emailTaken' }, 'A team member with this email already exists')
  if (!await isEmailConfigured(ctx)) throw conflict({ key: 'team.errors.setUpEmail' }, 'Set up email first')

  const token = randomBytes(32).toString('base64url')
  await db(ctx).insert(teamLinks).values({ kind: 'email', key: hashOf(token), memberId: teamMember.id, newEmail: email, expiresAt: new Date(Date.now() + EMAIL_MS) })
  const url = `${(ctx.adminUrl ?? '').replace(/\/+$/, '')}/confirm-email?token=${token}`
  const { language, siteName } = await wordsFor(ctx, teamMember.locale)
  await sendEmail(systemContext(ctx, 'email-change', ctx.via), { to: [email], ...await composeEmail(ctx, 'team.email-change', language, { name: teamMember.name, siteName, link: url }) }, { source: 'email-change', link: true })
  try {
    await sendEmail(systemContext(ctx, 'email-change', ctx.via), { to: [teamMember.email], ...await composeEmail(ctx, 'team.email-change-notice', language, { name: teamMember.name, siteName, newEmail: email }) }, { source: 'email-change' })
  } catch (error) {
    log.error('the email change notice could not be sent', { error })
  }
  await recordAuditAlone(ctx, ctx, { action: 'team.update', targetType: 'team-member', targetId: teamMember.id, summary: `Asked to change their email to ${email}` })
  return { ok: true }
}

/**
 * Confirms an email change with the emailed link. **Public**: the token is the proof. VALIDATION when the link is
 * unknown, used or expired, or the team member can no longer sign in; CONFLICT when the address was taken meanwhile. The
 * team member's other email links go too. Audited as `team.update` by the team member.
 */
export async function confirmEmailChange(ctx: ServiceContext, input: ConfirmEmailChangeInput): Promise<{ email: string }> {
  const { token } = parseInput(ConfirmEmailChangeInput, input)
  const invalid = () => validation(INVALID_INPUT, 'Invalid input', [{ path: 'token', message: 'This link is invalid or has expired', key: 'team.errors.linkInvalid' }])
  const [link] = await db(ctx).select().from(teamLinks)
    .where(and(eq(teamLinks.kind, 'email'), eq(teamLinks.key, hashOf(token)), gt(teamLinks.expiresAt, new Date())))
  if (!link?.newEmail) throw invalid()
  const email = link.newEmail
  const [teamMember] = await db(ctx).select().from(teamMembers).where(eq(teamMembers.id, link.memberId))
  if (!teamMember || !teamMember.active || teamMember.role === 'ai') throw invalid()
  try {
    await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      // Their row first: a password link being issued to the old address is waited for, and then forgotten below (CP1).
      await tx.select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.id, teamMember.id)).for('update')
      const removed = await tx.delete(teamLinks)
        .where(and(eq(teamLinks.kind, 'email'), eq(teamLinks.memberId, teamMember.id)))
        .returning({ id: teamLinks.id })
      if (!removed.some(row => row.id === link.id)) throw invalid()
      await forgetPasswordLinks(tx, teamMember.id)
      // The provider's account was linked by the old address (decision 0009 point 10).
      await removeProviderLinks(tx, teamMember.id)
      await tx.update(teamMembers).set({ email }).where(eq(teamMembers.id, teamMember.id))
      // Better Auth's copy follows, the new address proved by its link.
      await followTeamMember(tx, teamMember.id, { confirmed: true })
      await emitEvent(withDb(ctx, tx), 'team.member.email-changed', { type: 'team-member', id: teamMember.id }, { from: teamMember.email.toLowerCase(), to: email.toLowerCase() })
      await recordAudit(withDb(ctx, tx), { actor: { id: teamMember.id, role: teamMember.role, name: teamMember.name }, via: ctx.via }, { action: 'team.update', targetType: 'team-member', targetId: teamMember.id, summary: `Changed their email from ${teamMember.email} to ${email}`, meta: { from: teamMember.email, to: email } })
    })
  } catch (error) {
    if (isUniqueViolation(error, 'team_members_email_unique')) throw conflict({ key: 'team.errors.emailTaken' }, 'A team member with this email already exists')
    throw error
  }
  return { email }
}
