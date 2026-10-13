import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, like } from 'drizzle-orm'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { conflict, notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { normalizeUuid } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server/audit'
import { isEmailConfigured, sendEmail } from '../../email/server/email'
import { readSiteSettings } from '../../settings/server/settings'
import { ForgotPasswordInput, ResetPasswordInput } from '../shared/auth'
import { setPasswordOf } from './users'

/*
 * Password links for editors (known issue 3.5): "forgot your password" and invitations. Both email a one-time link to
 * `/reset-password?token=…` on the admin. The token is random; only its SHA-256 is stored (in Better Auth's
 * `auth_verifications` table, under our own `shade-password:` prefix), with the user's id and an expiry. Using a
 * link sets the password the same way an admin's "Set password" does (every session ends) and removes all of the
 * user's links.
 */

const PREFIX = 'shade-password:'
const RESET_MS = 60 * 60 * 1000
const INVITE_MS = 7 * 24 * 60 * 60 * 1000

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')

async function issueLink(ctx: ServiceContext, userId: string, validForMs: number): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await ctx.db.insert(tables.authVerifications).values({ identifier: `${PREFIX}${hashOf(token)}`, value: userId, expiresAt: new Date(Date.now() + validForMs) })
  return `${(ctx.publicUrl ?? '').replace(/\/+$/, '')}/reset-password?token=${token}`
}

const WORDS = {
  nl: {
    resetSubject: (site: string) => `Nieuw wachtwoord voor het beheer van ${site}`,
    reset: (name: string, site: string, url: string) => [`Beste ${name},`, '', `Kies een nieuw wachtwoord voor het beheer van ${site}:`, '', url, '', 'De link werkt een uur en één keer. Heb je dit niet gevraagd? Dan kun je deze e-mail negeren; je wachtwoord blijft hetzelfde.'],
    inviteSubject: (site: string) => `Je bent uitgenodigd voor het beheer van ${site}`,
    invite: (name: string, site: string, url: string) => [`Beste ${name},`, '', `Je hebt een account gekregen voor het beheer van ${site}. Kies een wachtwoord om in te loggen:`, '', url, '', 'De link werkt zeven dagen en één keer.']
  },
  en: {
    resetSubject: (site: string) => `A new password for the admin of ${site}`,
    reset: (name: string, site: string, url: string) => [`Dear ${name},`, '', `Choose a new password for the admin of ${site}:`, '', url, '', 'The link works once, for an hour. Did not ask for this? Then you can ignore this email; your password stays the same.'],
    inviteSubject: (site: string) => `You are invited to the admin of ${site}`,
    invite: (name: string, site: string, url: string) => [`Dear ${name},`, '', `You have an account for the admin of ${site}. Choose a password to sign in:`, '', url, '', 'The link works once, for seven days.']
  }
}

async function wordsFor(ctx: ServiceContext, locale: string | null) {
  const site = await readSiteSettings(ctx.db)
  const language = locale ?? site.languages.default
  return { words: language.startsWith('nl') ? WORDS.nl : WORDS.en, siteName: site.siteName }
}

/**
 * "Forgot your password": emails a reset link to an active editor or admin with this address. **Public.** Always
 * answers the same, so it never tells whether an account exists; AI users, inactive users and unknown addresses get
 * nothing. Rate limited by the route. Audited (`users.password`) when a link was sent.
 */
export async function requestPasswordReset(ctx: ServiceContext, input: ForgotPasswordInput): Promise<{ ok: true }> {
  const { email } = parseInput(ForgotPasswordInput, input)
  const [user] = await ctx.db.select().from(tables.users).where(eq(tables.users.email, email))
  if (!user || !user.active || user.role === 'ai' || !await isEmailConfigured(ctx.db)) return { ok: true }
  const url = await issueLink(ctx, user.id, RESET_MS)
  const { words, siteName } = await wordsFor(ctx, user.locale)
  try {
    await sendEmail(ctx, { to: [user.email], subject: words.resetSubject(siteName), text: words.reset(user.name, siteName, url).join('\n') }, 'password-reset')
  } catch (error) {
    console.error('[users] the password reset email could not be sent', error)
  }
  await recordAudit(ctx.db, { actor: { id: user.id, role: user.role, name: user.name }, via: ctx.via }, { action: 'users.password', targetType: 'user', targetId: user.id, summary: 'Asked for a password reset link' })
  return { ok: true }
}

/**
 * Emails an invitation: a link to choose a password, valid for seven days. Permission `users.manage`. Not for AI
 * users or inactive users (VALIDATION); CONFLICT when email is not set up. Audited.
 */
export async function sendInvitation(ctx: ServiceContext, id: string): Promise<{ ok: true }> {
  assertCan(ctx.actor, 'users.manage')
  const userId = normalizeUuid(id)
  const [user] = userId ? await ctx.db.select().from(tables.users).where(eq(tables.users.id, userId)) : []
  if (!user) throw notFound('User not found')
  if (user.role === 'ai' || !user.active) throw validation('Only active editors and admins can be invited')
  if (!await isEmailConfigured(ctx.db)) throw conflict('Set up email first')
  const url = await issueLink(ctx, user.id, INVITE_MS)
  const { words, siteName } = await wordsFor(ctx, user.locale)
  await sendEmail(ctx, { to: [user.email], subject: words.inviteSubject(siteName), text: words.invite(user.name, siteName, url).join('\n') }, 'invitation')
  await recordAudit(ctx.db, ctx, { action: 'users.manage', targetType: 'user', targetId: user.id, summary: `Invited ${user.email}` })
  return { ok: true }
}

/**
 * Sets a password with an emailed link. **Public**: the token is the proof. VALIDATION when the link is unknown,
 * used or expired, or the user can no longer sign in. Every session of the user ends, and all their links are
 * removed. Audited as `users.password` by the user.
 */
export async function resetPasswordWithLink(ctx: ServiceContext, input: ResetPasswordInput): Promise<{ ok: true }> {
  const { token, newPassword } = parseInput(ResetPasswordInput, input)
  const invalid = () => validation('Invalid input', [{ path: 'token', message: 'This link is invalid or has expired' }])
  const [link] = await ctx.db.select().from(tables.authVerifications)
    .where(and(eq(tables.authVerifications.identifier, `${PREFIX}${hashOf(token)}`), gt(tables.authVerifications.expiresAt, new Date())))
  if (!link) throw invalid()
  const [user] = await ctx.db.select().from(tables.users).where(eq(tables.users.id, link.value))
  if (!user || !user.active || user.role === 'ai') throw invalid()
  await ctx.db.transaction(async (tx) => {
    // One use: this link and any other of theirs go.
    const removed = await tx.delete(tables.authVerifications).where(and(like(tables.authVerifications.identifier, `${PREFIX}%`), eq(tables.authVerifications.value, user.id))).returning({ id: tables.authVerifications.id })
    if (!removed.some(row => row.id === link.id)) throw invalid()
    await setPasswordOf(tx, user.id, newPassword)
    await recordAudit(tx, { actor: { id: user.id, role: user.role, name: user.name }, via: ctx.via }, { action: 'users.password', targetType: 'user', targetId: user.id, summary: 'Set own password with an emailed link' })
  })
  return { ok: true }
}
