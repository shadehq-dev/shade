import { count, desc, eq, ilike, or } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../kernel/common.ts'
import { systemContext, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, notFound, parseInput } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { likePattern, normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { eraseAccountData } from '../../privacy/server/index.ts'
import { composeEmail, isEmailConfigured, sendEmail } from '../../email/server/index.ts'
import { readProviderSettings, writeProviderSettings, missingDependencies, neededBy, registerProviderSetup, withProviderLock } from '../../providers/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { settingsIn } from '../../settings/shared/index.ts'
import { UpdateAccountInput, AccountSettings, AccountListQuery, type Account, type AccountSettingsView } from '../shared/accounts.ts'
import type { AccountMail } from './auth-loader.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
import { accounts } from './accounts.sql.ts'
import { activeSessionCounts, confirmedAmong, endAccountSessions, followAccount, isConfirmed } from './auth-store.ts'
import { log } from '../../../kernel/log.ts'

/*
 * Accounts as the admin manages them (decisions 0006, 0011): switching them on, the list of accounts,
 * and deleting an account (an account's request under the GDPR). Signing up and in is auth.ts's (on Better Auth).
 */

const PROVIDER = 'accounts'

/** True when accounts can sign up and sign in. */
export async function isAccountsOn(db: DbOrTx): Promise<boolean> {
  return AccountSettings.safeParse((await readProviderSettings(db, PROVIDER)).settings).data?.enabled ?? false
}

// Accounts confirm their address by email: accounts need email, and email stays while they are on.
registerProviderSetup({ name: PROVIDER, enabled: isAccountsOn, dependsOn: ['email'], importSettings: (ctx, settings) => updateAccountSettings(ctx, settings as z.input<typeof AccountSettings>) })

/** Whether accounts are on and email is ready. Permission `settings.read`. */
export async function getAccountSettings(ctx: ServiceContext): Promise<AccountSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  return { enabled: await isAccountsOn(ctx.db), emailReady: await isEmailConfigured(ctx.db) }
}

/**
 * Switches accounts on or off. Permission `settings.update`. CONFLICT when switching on without email
 * (accounts confirm their address by email). Switching off keeps the accounts; nobody can sign in meanwhile. Checked and
 * written under the provider lock, so email cannot be unconfigured at the same time (decision 0010).
 */
export async function updateAccountSettings(ctx: ServiceContext, input: z.input<typeof AccountSettings>): Promise<AccountSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const settings = parseInput(AccountSettings, input)
  await ctx.db.transaction(async (tx) => {
    await withProviderLock(tx)
    if (settings.enabled && (await missingDependencies(tx, PROVIDER)).includes('email')) throw conflict({ key: 'accounts.errors.setUpEmail' }, 'Set up email first: accounts confirm their address by email')
    // A plugin that is on and requires the accounts capability needs accounts (provider settings, decision 0008 point 1).
    if (!settings.enabled && (await neededBy(tx, PROVIDER)).plugins) throw conflict({ key: 'accounts.errors.stillNeeded' }, 'Accounts are still needed by a plugin with account roles or routes: switch it off first')
    await writeProviderSettings(tx, ctx, PROVIDER, settings, {})
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'provider', targetId: PROVIDER, summary: `Switched accounts ${settings.enabled ? 'on' : 'off'}` })
  })
  return getAccountSettings(ctx)
}

const toAccount = (row: typeof accounts.$inferSelect, confirmed: boolean, sessions = 0): Account => ({
  id: row.id,
  name: row.name,
  email: row.email,
  emailVerified: confirmed,
  sessions,
  createdAt: toIso(row.createdAt)
})

async function accountRow(db: DbOrTx, id: string) {
  const key = normalizeUuid(id)
  const [row] = key ? await db.select().from(accounts).where(eq(accounts.id, key)) : []
  if (!row) throw notFound({ key: 'accounts.errors.accountNotFound' }, 'Account not found')
  return row
}

/** Accounts, newest first, by name or email. Permission `private.read`. */
export async function listAccounts(ctx: ServiceContext, query: z.input<typeof AccountListQuery>): Promise<Paginated<Account>> {
  assertCan(ctx.actor, 'private.read')
  const parsed = parseInput(AccountListQuery, query)
  const where = parsed.search ? or(ilike(accounts.name, likePattern(parsed.search)), ilike(accounts.email, likePattern(parsed.search))) : undefined
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(accounts).where(where).orderBy(desc(accounts.createdAt), desc(accounts.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(accounts).where(where)
  ])
  const ids = rows.map(row => row.id)
  const [sessions, confirmed] = await Promise.all([activeSessionCounts(ctx.db, ids), confirmedAmong(ctx.db, ids)])
  return { items: rows.map(row => toAccount(row, confirmed.has(row.id), sessions.get(row.id) ?? 0)), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Helps an account: corrects their name. Permission `settings.update`. NOT_FOUND; VALIDATION for anything else, such as
 * confirming the address by hand (decision 0006: `sendAccountPasswordLink` instead). Audited as `accounts.update`,
 * without the name or address.
 */
export async function updateAccount(ctx: ServiceContext, id: string, input: z.input<typeof UpdateAccountInput>): Promise<Account> {
  assertCan(ctx.actor, 'settings.update')
  const changes = parseInput(UpdateAccountInput, input)
  const row = await accountRow(ctx.db, id)
  const updated = await ctx.db.transaction(async (tx) => {
    const [after] = await tx.update(accounts).set({ ...changes, updatedAt: new Date() }).where(eq(accounts.id, row.id)).returning()
    await followAccount(tx, row.id)
    await recordAudit(tx, ctx, { action: 'accounts.update', targetType: 'account', targetId: row.id, summary: 'Changed an account', meta: { fields: Object.keys(changes) } })
    return after!
  })
  return toAccount(updated, await isConfirmed(ctx.db, row.id), (await activeSessionCounts(ctx.db, [row.id])).get(row.id) ?? 0)
}

/**
 * Sends an account the confirmation email again. Permission `settings.update`. NOT_FOUND; CONFLICT when the address
 * is confirmed already. `send` is Better Auth's (the route passes it in: the link is signed by the account auth).
 */
export async function resendAccountConfirmation(ctx: ServiceContext, id: string, send: (email: string) => Promise<void>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const row = await accountRow(ctx.db, id)
  if (await isConfirmed(ctx.db, row.id)) throw conflict({ key: 'accounts.errors.alreadyConfirmed' }, 'This address is confirmed already')
  await send(row.email)
  await recordAudit(ctx.db, ctx, { action: 'accounts.confirmation', targetType: 'account', targetId: row.id, summary: 'Sent an account the confirmation email again' })
}

/**
 * Sends an account a link to choose a password (decision 0006): Better Auth's reset email for the address. Once used it
 * confirms the address and ends every session of the account, so it also helps an owner who can't confirm (someone
 * else chose the account's password, or they forgot it). An admin never confirms an address by hand. Permission
 * `settings.update`. NOT_FOUND. `send` is Better Auth's (the route passes it in: the link is signed by the account
 * auth). Audited as `accounts.password-link`, without the address.
 */
export async function sendAccountPasswordLink(ctx: ServiceContext, id: string, send: (email: string) => Promise<void>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const row = await accountRow(ctx.db, id)
  await send(row.email)
  await recordAudit(ctx.db, ctx, { action: 'accounts.password-link', targetType: 'account', targetId: row.id, summary: 'Sent an account a link to choose a password' })
}

/** Ends every session of an account (signed in on a shared computer). Permission `settings.update`. NOT_FOUND. */
export async function signOutAccount(ctx: ServiceContext, id: string): Promise<{ ended: number }> {
  assertCan(ctx.actor, 'settings.update')
  const row = await accountRow(ctx.db, id)
  return ctx.db.transaction(async (tx) => {
    const ended = await endAccountSessions(tx, row.id)
    await recordAudit(tx, ctx, { action: 'accounts.sign-out', targetType: 'account', targetId: row.id, summary: `Signed an account out everywhere (${ended} session(s))` })
    return { ended }
  })
}

/** Deletes an account's account with its sessions (a GDPR request). Permission `settings.update`. NOT_FOUND. */
export async function deleteAccount(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const key = normalizeUuid(id)
  await ctx.db.transaction(async (tx) => {
    const [deleted] = key ? await tx.delete(accounts).where(eq(accounts.id, key)).returning({ id: accounts.id }) : []
    if (!deleted) throw notFound({ key: 'accounts.errors.accountNotFound' }, 'Account not found')
    // What is kept by the account's id goes with it: plugins' kv for the account (decision 0018).
    await eraseAccountData(tx, [deleted.id])
    // No name or address in the audit log: the account is gone, its personal data should be too.
    await recordAudit(tx, ctx, { action: 'accounts.delete', targetType: 'account', targetId: deleted.id, summary: 'Deleted an account' })
  })
}

/**
 * The language an account email is written in (known issue 3.7): the language of the page the account came from. The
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

/** The email each kind of account mail is (decision 0010 point 30: its wording an admin may edit). */
const ACCOUNT_MAILS = { verify: 'accounts.confirm', exists: 'accounts.account-exists', reset: 'accounts.password-reset' } as const satisfies Record<AccountMail['kind'], string>

/**
 * Sends an account's confirmation, reset or existing-account email, in the language of the page they came from (`linkLanguage`), through the email service. A
 * failure is logged and not passed on: Better Auth would otherwise tell the account more than it should.
 */
export async function sendAccountMail(ctx: ServiceContext, mail: AccountMail): Promise<void> {
  try {
    const site = await readSiteSettings(ctx.db)
    const language = linkLanguage(mail.url, site.languages)
    const siteName = settingsIn(site, language).siteName
    const name = mail.name.replace(/[\r\n]+/g, ' ').trim()
    const message = await composeEmail(ctx.db, ACCOUNT_MAILS[mail.kind], language, { name, siteName, link: mail.url })
    await sendEmail(systemContext(ctx, 'account-account', ctx.via), { to: [mail.to], ...message }, { source: 'accounts', link: true })
  } catch (error) {
    log.error(`the ${mail.kind} email could not be sent`, { error })
  }
}
