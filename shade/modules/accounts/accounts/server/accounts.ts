import { count, desc, eq, ilike, or } from 'drizzle-orm'
import { recordAudit, recordAuditAlone } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import type { Paginated } from '../../../../kernel/common.ts'
import { systemContext, type ServiceContext, inTransaction } from '../../../../kernel/context.ts'
import { bumpCounter, USAGE_OWNER } from '../../../../kernel/counters/index.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, notFound, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { likePattern, normalizeUuid, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import { eraseAccountData } from '../../../../features/privacy/server/index.ts'
import { composeEmail, isEmailConfigured, sendEmail } from '../../../email/email/server/index.ts'
import { readProviderSettings, writeProviderSettings, missingDependencies, neededBy, registerProviderSetup, withProviderLock } from '../../../../kernel/providers/index.ts'
import { readSiteSettings } from '../../../settings/settings/server/index.ts'
import { settingsIn } from '../../../settings/settings/shared/index.ts'
import { UpdateAccountInput, AccountSettings, AccountListQuery, type Account, type AccountSettingsInput, type AccountSettingsView } from '../shared/accounts.ts'
import type { AccountMail } from './auth-loader.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
import { accounts } from './accounts.sql.ts'
import { activeSessionCounts, confirmedAmong, endAccountSessions, followAccount, isConfirmed } from './auth-store.ts'
import { log } from '../../../../kernel/log.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Accounts as the admin manages them (decisions 0010, 0009): switching them on, the list of accounts,
 * and deleting an account (an account's request under the GDPR). Signing up and in is auth.ts's (on Better Auth).
 */

const PROVIDER = 'accounts'

/** True when accounts can sign up and sign in. */
export async function isAccountsOn(ctx: DataContext): Promise<boolean> {
  return (await storedSettings(db(ctx))).enabled
}

/** The accounts' settings as stored; off, without organisations of their own, when nothing is stored yet. */
async function storedSettings(db: DbOrTx): Promise<AccountSettings> {
  return AccountSettings.safeParse((await readProviderSettings(db, PROVIDER)).settings).data ?? { enabled: false, createOrganisations: false }
}

/** True when accounts are on and may start organisations of their own from the site (decision 0009). */
export async function mayAccountsCreateOrganisations(db: DbOrTx): Promise<boolean> {
  const settings = await storedSettings(db)
  return settings.enabled && settings.createOrganisations
}

// Accounts confirm their address by email: accounts need email, and email stays while they are on.
registerProviderSetup({ name: PROVIDER, enabled: own(db => isAccountsOn({ db })), dependsOn: ['email'], importSettings: (ctx, settings) => updateAccountSettings(ctx, settings as AccountSettingsInput) })

/** Whether accounts are on and email is ready. Permission `settings.read`. */
export async function getAccountSettings(ctx: ServiceContext): Promise<AccountSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  return { ...await storedSettings(db(ctx)), emailReady: await isEmailConfigured(ctx) }
}

/**
 * Switches accounts on or off, and whether they may start organisations of their own (`createOrganisations`, decision
 * 0009; what is left out stays as it was). Permission `settings.update`. CONFLICT when switching on without email
 * (accounts confirm their address by email). Switching off keeps the accounts; nobody can sign in meanwhile. Checked and
 * written under the provider lock, so email cannot be unconfigured at the same time (decision 0013).
 */
export async function updateAccountSettings(ctx: ServiceContext, input: AccountSettingsInput | Partial<AccountSettings>): Promise<AccountSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const changes = parseInput(AccountSettings.partial(), input)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await withProviderLock(tx)
    const before = await storedSettings(tx)
    const settings: AccountSettings = { ...before, ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) }
    if (settings.enabled && (await missingDependencies(tx, PROVIDER)).includes('email')) throw conflict({ key: 'accounts.errors.setUpEmail' }, 'Set up email first: accounts confirm their address by email')
    // A module that is on and requires the accounts capability needs accounts (provider settings, decision 0011 point 11).
    if (!settings.enabled && (await neededBy(tx, PROVIDER)).plugins) throw conflict({ key: 'accounts.errors.stillNeeded' }, 'Accounts are still needed by a plugin with account roles or routes: switch it off first')
    await writeProviderSettings(tx, ctx, PROVIDER, settings, {})
    const summary = settings.enabled !== before.enabled
      ? `Switched accounts ${settings.enabled ? 'on' : 'off'}`
      : `${settings.createOrganisations ? 'Let' : 'Stopped'} accounts start${settings.createOrganisations ? '' : 'ing'} organisations`
    await recordAudit(inTx, ctx, { action: 'settings.update', targetType: 'provider', targetId: PROVIDER, summary, meta: { enabled: settings.enabled, createOrganisations: settings.createOrganisations } })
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
    db(ctx).select().from(accounts).where(where).orderBy(desc(accounts.createdAt), desc(accounts.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(accounts).where(where)
  ])
  const ids = rows.map(row => row.id)
  const [sessions, confirmed] = await Promise.all([activeSessionCounts(db(ctx), ids), confirmedAmong(db(ctx), ids)])
  return { items: rows.map(row => toAccount(row, confirmed.has(row.id), sessions.get(row.id) ?? 0)), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Helps an account: corrects their name. Permission `settings.update`. NOT_FOUND; VALIDATION for anything else, such as
 * confirming the address by hand (decision 0010: `sendAccountPasswordLink` instead). Audited as `accounts.update`,
 * without the name or address.
 */
export async function updateAccount(ctx: ServiceContext, id: string, input: z.input<typeof UpdateAccountInput>): Promise<Account> {
  assertCan(ctx.actor, 'settings.update')
  const changes = parseInput(UpdateAccountInput, input)
  const row = await accountRow(db(ctx), id)
  const updated = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [after] = await tx.update(accounts).set({ ...changes, updatedAt: new Date() }).where(eq(accounts.id, row.id)).returning()
    await followAccount(tx, row.id)
    await recordAudit(inTx, ctx, { action: 'accounts.update', targetType: 'account', targetId: row.id, summary: 'Changed an account', meta: { fields: Object.keys(changes) } })
    return after!
  })
  return toAccount(updated, await isConfirmed(db(ctx), row.id), (await activeSessionCounts(db(ctx), [row.id])).get(row.id) ?? 0)
}

/**
 * Sends an account the confirmation email again. Permission `settings.update`. NOT_FOUND; CONFLICT when the address
 * is confirmed already. `send` is Better Auth's (the route passes it in: the link is signed by the account auth).
 */
export async function resendAccountConfirmation(ctx: ServiceContext, id: string, send: (email: string) => Promise<void>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const row = await accountRow(db(ctx), id)
  if (await isConfirmed(db(ctx), row.id)) throw conflict({ key: 'accounts.errors.alreadyConfirmed' }, 'This address is confirmed already')
  await send(row.email)
  await recordAuditAlone(ctx, ctx, { action: 'accounts.confirmation', targetType: 'account', targetId: row.id, summary: 'Sent an account the confirmation email again' })
}

/**
 * Sends an account a link to choose a password (decision 0010): Better Auth's reset email for the address. Once used it
 * confirms the address and ends every session of the account, so it also helps an owner who can't confirm (someone
 * else chose the account's password, or they forgot it). An admin never confirms an address by hand. Permission
 * `settings.update`. NOT_FOUND. `send` is Better Auth's (the route passes it in: the link is signed by the account
 * auth). Audited as `accounts.password-link`, without the address.
 */
export async function sendAccountPasswordLink(ctx: ServiceContext, id: string, send: (email: string) => Promise<void>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const row = await accountRow(db(ctx), id)
  await send(row.email)
  await recordAuditAlone(ctx, ctx, { action: 'accounts.password-link', targetType: 'account', targetId: row.id, summary: 'Sent an account a link to choose a password' })
}

/** Ends every session of an account (signed in on a shared computer). Permission `settings.update`. NOT_FOUND. */
export async function signOutAccount(ctx: ServiceContext, id: string): Promise<{ ended: number }> {
  assertCan(ctx.actor, 'settings.update')
  const row = await accountRow(db(ctx), id)
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const ended = await endAccountSessions(tx, row.id)
    await recordAudit(inTx, ctx, { action: 'accounts.sign-out', targetType: 'account', targetId: row.id, summary: `Signed an account out everywhere (${ended} session(s))` })
    return { ended }
  })
}

/** Deletes an account's account with its sessions (a GDPR request). Permission `settings.update`. NOT_FOUND. */
export async function deleteAccount(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const key = normalizeUuid(id)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [found] = key ? await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, key)).for('update') : []
    if (!found) throw notFound({ key: 'accounts.errors.accountNotFound' }, 'Account not found')
    // What is kept by the account's id goes first, while it can still be found: modules' kv for the account (decision
    // 0017), and its organisations' memberships, whose next in rank becomes owner (decision 0009 point 23.5).
    await eraseAccountData(inTx, [found.id])
    const [deleted] = await tx.delete(accounts).where(eq(accounts.id, found.id)).returning({ id: accounts.id })
    if (!deleted) throw notFound({ key: 'accounts.errors.accountNotFound' }, 'Account not found')
    // The accounts counter (RS5h): one account fewer, in the same transaction.
    await bumpCounter(tx, USAGE_OWNER, 'accounts', -1)
    // No name or address in the audit log: the account is gone, its personal data should be too.
    await recordAudit(inTx, ctx, { action: 'accounts.delete', targetType: 'account', targetId: deleted.id, summary: 'Deleted an account' })
  })
}

/**
 * The language an account email is written in (known issue 3.7): the language of the page the account came from. The
 * account page asks Better Auth to send them back to itself (`callbackURL`, `/en/account`); a confirmation or reset
 * link is that page itself, the token in its fragment (`confirmationLink`, `resetLink`, decision 0010), and Better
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

/** The email each kind of account mail is (decision 0013 point 23: its wording an admin may edit). */
const ACCOUNT_MAILS = { verify: 'accounts.confirm', exists: 'accounts.account-exists', reset: 'accounts.password-reset' } as const satisfies Record<AccountMail['kind'], string>

/**
 * Sends an account's confirmation, reset or existing-account email, in the language of the page they came from (`linkLanguage`), through the email service. A
 * failure is logged and not passed on: Better Auth would otherwise tell the account more than it should.
 */
export async function sendAccountMail(ctx: ServiceContext, mail: AccountMail): Promise<void> {
  try {
    const site = await readSiteSettings(ctx)
    const language = linkLanguage(mail.url, site.languages)
    const siteName = settingsIn(site, language).siteName
    const name = mail.name.replace(/[\r\n]+/g, ' ').trim()
    const message = await composeEmail(ctx, ACCOUNT_MAILS[mail.kind], language, { name, siteName, link: mail.url })
    await sendEmail(systemContext(ctx, 'account-account', ctx.via), { to: [mail.to], ...message }, { source: 'accounts', link: true })
  } catch (error) {
    log.error(`the ${mail.kind} email could not be sent`, { error })
  }
}
