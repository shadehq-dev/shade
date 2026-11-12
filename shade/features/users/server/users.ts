import { and, count, desc, eq, gt, ilike, inArray, or } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../kernel/common.ts'
import { systemContext, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { likePattern, normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { eraseAccountData } from '../../privacy/server/index.ts'
import { isEmailConfigured, sendEmail } from '../../email/server/index.ts'
import { readProviderSettings, writeProviderSettings, missingDependencies, neededBy, registerProviderSetup, withProviderLock } from '../../providers/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { settingsIn } from '../../settings/shared/index.ts'
import { UpdateUserInput, UserAccountSettings, UserListQuery, type User, type UserAccountSettingsView } from '../shared/users.ts'
import type { UserMail } from './auth-loader.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
import { userSessions, users } from './users.sql.ts'
import { log } from '../../../kernel/log.ts'

/*
 * User accounts as the admin manages them (decisions 0006, 0011): switching them on, the list of users,
 * and deleting an account (a user's request under the GDPR). Signing up and in is Better Auth's (auth.ts).
 */

const PROVIDER = 'user-accounts'

/** True when users can sign up and sign in. */
export async function isUserAccountsOn(db: DbOrTx): Promise<boolean> {
  return UserAccountSettings.safeParse((await readProviderSettings(db, PROVIDER)).settings).data?.enabled ?? false
}

/**
 * Which of Better Auth's user endpoints are served (decision 0006, review API 4), whatever serves them: none while
 * accounts are off (NOT_FOUND). `verify-email` never: confirming an address takes the password too (the API's own
 * confirm route). Nor the reset link's `GET /reset-password/:token`: the reset email links to the site's account page
 * with the token in the fragment, and Better Auth's redirect would put it in the site's query string; for the same
 * reason a reset that carries its token in the query string, which Better Auth would accept, is refused (VALIDATION).
 * `action` is the first segment after the auth path, in lower case.
 */
export async function assertUserAuthRequest(db: DbOrTx, request: { action: string, method: string, url: string }): Promise<void> {
  if (!await isUserAccountsOn(db)) throw notFound()
  const { action, method } = request
  if (action === 'verify-email' || (action === 'reset-password' && method !== 'POST')) throw notFound()
  if (action === 'reset-password' && new URL(request.url).searchParams.has('token')) throw validation({ key: 'users.errors.resetTokenInBody' }, 'The reset token belongs in the request body')
}

// Users confirm their address by email: accounts need email, and email stays while they are on.
registerProviderSetup({ name: PROVIDER, enabled: isUserAccountsOn, dependsOn: ['email'] })

/** Whether accounts are on and email is ready. Permission `settings.read`. */
export async function getUserAccountSettings(ctx: ServiceContext): Promise<UserAccountSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  return { enabled: await isUserAccountsOn(ctx.db), emailReady: await isEmailConfigured(ctx.db) }
}

/**
 * Switches user accounts on or off. Permission `settings.update`. CONFLICT when switching on without email
 * (users confirm their address by email). Switching off keeps the accounts; nobody can sign in meanwhile. Checked and
 * written under the provider lock, so email cannot be unconfigured at the same time (decision 0010).
 */
export async function updateUserAccountSettings(ctx: ServiceContext, input: z.input<typeof UserAccountSettings>): Promise<UserAccountSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const settings = parseInput(UserAccountSettings, input)
  await ctx.db.transaction(async (tx) => {
    await withProviderLock(tx)
    if (settings.enabled && (await missingDependencies(tx, PROVIDER)).includes('email')) throw conflict({ key: 'users.errors.setUpEmail' }, 'Set up email first: users confirm their address by email')
    // A plugin that is on and requires the users capability needs accounts (provider settings, decision 0008 point 1).
    if (!settings.enabled && (await neededBy(tx, PROVIDER)).plugins) throw conflict({ key: 'users.errors.stillNeeded' }, 'User accounts are still needed by a plugin with user roles or routes: switch it off first')
    await writeProviderSettings(tx, ctx, PROVIDER, settings, {})
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'provider', targetId: PROVIDER, summary: `Switched user accounts ${settings.enabled ? 'on' : 'off'}` })
  })
  return getUserAccountSettings(ctx)
}

const toUser = (row: typeof users.$inferSelect, sessions = 0): User => ({
  id: row.id,
  name: row.name,
  email: row.email,
  emailVerified: row.emailVerified,
  sessions,
  createdAt: toIso(row.createdAt)
})

/** Active sessions per user. */
async function sessionCounts(db: DbOrTx, ids: string[], now = new Date()): Promise<Map<string, number>> {
  if (!ids.length) return new Map()
  const rows = await db.select({ id: userSessions.userId, value: count() }).from(userSessions)
    .where(and(inArray(userSessions.userId, ids), gt(userSessions.expiresAt, now)))
    .groupBy(userSessions.userId)
  return new Map(rows.map(row => [row.id, row.value]))
}

async function userRow(db: DbOrTx, id: string) {
  const key = normalizeUuid(id)
  const [row] = key ? await db.select().from(users).where(eq(users.id, key)) : []
  if (!row) throw notFound({ key: 'users.errors.userNotFound' }, 'User not found')
  return row
}

/** Users, newest first, by name or email. Permission `private.read`. */
export async function listUsers(ctx: ServiceContext, query: z.input<typeof UserListQuery>): Promise<Paginated<User>> {
  assertCan(ctx.actor, 'private.read')
  const parsed = parseInput(UserListQuery, query)
  const where = parsed.search ? or(ilike(users.name, likePattern(parsed.search)), ilike(users.email, likePattern(parsed.search))) : undefined
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(users).where(where).orderBy(desc(users.createdAt), desc(users.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(users).where(where)
  ])
  const sessions = await sessionCounts(ctx.db, rows.map(row => row.id))
  return { items: rows.map(row => toUser(row, sessions.get(row.id) ?? 0)), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Helps a user: corrects their name. Permission `settings.update`. NOT_FOUND; VALIDATION for anything else, such as
 * confirming the address by hand (decision 0006: `sendUserPasswordLink` instead). Audited as `users.update`,
 * without the name or address.
 */
export async function updateUser(ctx: ServiceContext, id: string, input: z.input<typeof UpdateUserInput>): Promise<User> {
  assertCan(ctx.actor, 'settings.update')
  const changes = parseInput(UpdateUserInput, input)
  const row = await userRow(ctx.db, id)
  const updated = await ctx.db.transaction(async (tx) => {
    const [after] = await tx.update(users).set({ ...changes, updatedAt: new Date() }).where(eq(users.id, row.id)).returning()
    await recordAudit(tx, ctx, { action: 'users.update', targetType: 'user', targetId: row.id, summary: 'Changed a user account', meta: { fields: Object.keys(changes) } })
    return after!
  })
  return toUser(updated, (await sessionCounts(ctx.db, [row.id])).get(row.id) ?? 0)
}

/**
 * Sends a user the confirmation email again. Permission `settings.update`. NOT_FOUND; CONFLICT when the address
 * is confirmed already. `send` is Better Auth's (the route passes it in: the link is signed by the user auth).
 */
export async function resendUserConfirmation(ctx: ServiceContext, id: string, send: (email: string) => Promise<void>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const row = await userRow(ctx.db, id)
  if (row.emailVerified) throw conflict({ key: 'users.errors.alreadyConfirmed' }, 'This address is confirmed already')
  await send(row.email)
  await recordAudit(ctx.db, ctx, { action: 'users.confirmation', targetType: 'user', targetId: row.id, summary: 'Sent a user the confirmation email again' })
}

/**
 * Sends a user a link to choose a password (decision 0006): Better Auth's reset email for the address. Once used it
 * confirms the address and ends every session of the account, so it also helps an owner who can't confirm (someone
 * else chose the account's password, or they forgot it). An admin never confirms an address by hand. Permission
 * `settings.update`. NOT_FOUND. `send` is Better Auth's (the route passes it in: the link is signed by the user
 * auth). Audited as `users.password-link`, without the address.
 */
export async function sendUserPasswordLink(ctx: ServiceContext, id: string, send: (email: string) => Promise<void>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const row = await userRow(ctx.db, id)
  await send(row.email)
  await recordAudit(ctx.db, ctx, { action: 'users.password-link', targetType: 'user', targetId: row.id, summary: 'Sent a user a link to choose a password' })
}

/** Ends every session of a user (signed in on a shared computer). Permission `settings.update`. NOT_FOUND. */
export async function signOutUser(ctx: ServiceContext, id: string): Promise<{ ended: number }> {
  assertCan(ctx.actor, 'settings.update')
  const row = await userRow(ctx.db, id)
  return ctx.db.transaction(async (tx) => {
    const ended = await tx.delete(userSessions).where(eq(userSessions.userId, row.id)).returning({ id: userSessions.id })
    await recordAudit(tx, ctx, { action: 'users.sign-out', targetType: 'user', targetId: row.id, summary: `Signed a user out everywhere (${ended.length} session(s))` })
    return { ended: ended.length }
  })
}

/** Deletes a user's account with its sessions (a GDPR request). Permission `settings.update`. NOT_FOUND. */
export async function deleteUser(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const key = normalizeUuid(id)
  await ctx.db.transaction(async (tx) => {
    const [deleted] = key ? await tx.delete(users).where(eq(users.id, key)).returning({ id: users.id }) : []
    if (!deleted) throw notFound({ key: 'users.errors.userNotFound' }, 'User not found')
    // What is kept by the account's id goes with it: plugins' kv for the user (decision 0018).
    await eraseAccountData(tx, [deleted.id])
    // No name or address in the audit log: the account is gone, its personal data should be too.
    await recordAudit(tx, ctx, { action: 'users.delete', targetType: 'user', targetId: deleted.id, summary: 'Deleted a user account' })
  })
}

const WORDS = {
  nl: {
    verify: { subject: (site: string) => `Bevestig je e-mailadres voor ${site}`, body: (name: string, site: string, url: string) => [`Beste ${name},`, '', `Bevestig je e-mailadres om je account bij ${site} te gebruiken. Open de link en vul het wachtwoord in dat je bij het aanmaken koos:`, '', url, '', 'Heb je geen account aangemaakt? Dan kun je deze e-mail negeren: zonder deze link en het wachtwoord gebruikt niemand een account met jouw adres.'] },
    exists: { subject: (site: string) => `Je account bij ${site}`, body: (name: string, site: string, url: string) => [`Beste ${name},`, '', `Iemand, waarschijnlijk jij, wilde een account bij ${site} maken met dit e-mailadres, maar er is er al een. Kies met deze link een wachtwoord om het te gebruiken:`, '', url, '', 'De link werkt een uur. Was jij het niet? Dan kun je deze e-mail negeren.'] },
    reset: { subject: (site: string) => `Nieuw wachtwoord voor ${site}`, body: (name: string, site: string, url: string) => [`Beste ${name},`, '', `Kies een nieuw wachtwoord voor je account bij ${site}:`, '', url, '', 'De link werkt een uur. Heb je dit niet gevraagd? Dan kun je deze e-mail negeren.'] }
  },
  en: {
    verify: { subject: (site: string) => `Confirm your email address for ${site}`, body: (name: string, site: string, url: string) => [`Dear ${name},`, '', `Confirm your email address to use your account at ${site}. Open the link and enter the password you chose when you created it:`, '', url, '', 'Did not create an account? Then you can ignore this email: without this link and the password, nobody uses an account with your address.'] },
    exists: { subject: (site: string) => `Your account at ${site}`, body: (name: string, site: string, url: string) => [`Dear ${name},`, '', `Someone, probably you, tried to create an account at ${site} with this email address, but there is one already. Choose a password with this link to use it:`, '', url, '', 'The link works for an hour. Was it not you? Then you can ignore this email.'] },
    reset: { subject: (site: string) => `A new password for ${site}`, body: (name: string, site: string, url: string) => [`Dear ${name},`, '', `Choose a new password for your account at ${site}:`, '', url, '', 'The link works for an hour. Did not ask for this? Then you can ignore this email.'] }
  }
}

/**
 * The language a user email is written in (known issue 3.7): the language of the page the user came from. The
 * account page asks Better Auth to send them back to itself (`callbackURL`, `/en/account`); a confirmation or reset
 * link is that page itself, the token in its fragment (`confirmationLink`, `resetLink`, decision 0006), and Better
 * Auth's own links carry it as `callbackURL`. Its first path segment is the language when it is one of the site's
 * other languages. Otherwise the default language.
 */
export function linkLanguage(link: string, languages: { default: string, others: readonly { code: string }[] }): string {
  try {
    const url = new URL(link)
    const fragment = new URLSearchParams(url.hash.slice(1))
    const back = url.searchParams.get('callbackURL') ?? (fragment.has('confirm') || fragment.has('reset') ? link : null)
    const first = back ? new URL(back, 'http://site').pathname.split('/')[1] ?? '' : ''
    return languages.others.some(other => other.code === first) ? first : languages.default
  } catch {
    return languages.default
  }
}

/**
 * Sends a user's confirmation, reset or existing-account email, in the language of the page they came from (`linkLanguage`), through the email service. A
 * failure is logged and not passed on: Better Auth would otherwise tell the user more than it should.
 */
export async function sendUserMail(ctx: ServiceContext, mail: UserMail): Promise<void> {
  try {
    const site = await readSiteSettings(ctx.db)
    const language = linkLanguage(mail.url, site.languages)
    const words = language.startsWith('nl') ? WORDS.nl : WORDS.en
    const siteName = settingsIn(site, language).siteName
    const text = words[mail.kind]
    const name = mail.name.replace(/[\r\n]+/g, ' ').trim()
    await sendEmail(systemContext(ctx, 'user-account', ctx.via), { to: [mail.to], subject: text.subject(siteName).replace(/[\r\n]+/g, ' ').slice(0, 200), text: text.body(name, siteName, mail.url).join('\n') }, { source: 'user-accounts', link: true })
  } catch (error) {
    log.error(`the ${mail.kind} email could not be sent`, { error })
  }
}
