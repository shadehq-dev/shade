import { and, count, desc, eq, gt, ilike, inArray, or } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../kernel/common'
import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { conflict, notFound, parseInput } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { likePattern, normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers'
import { recordAudit } from '../../audit/server'
import { eraseAccountData } from '../../privacy/server'
import { isEmailConfigured, sendEmail } from '../../email/server'
import { readServiceSettings, writeServiceSettings, missingDependencies, neededBy, registerService } from '../../services/server'
import { readSiteSettings } from '../../settings/server'
import { settingsIn } from '../../settings/shared'
import { UpdateVisitorInput, VisitorAccountSettings, VisitorListQuery, type Visitor, type VisitorAccountSettingsView } from '../shared/visitors'
import type { VisitorMail } from './auth'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data'
import { visitorSessions, visitors as visitorsTable } from './visitors.sql'

/*
 * Visitor accounts as the admin manages them (decisions 0006, 0011): switching them on, the list of visitors,
 * and deleting an account (a visitor's request under the GDPR). Signing up and in is Better Auth's (auth.ts).
 */

const SERVICE = 'visitor-accounts'

/** True when visitors can sign up and sign in. */
export async function isVisitorAccountsOn(db: DbOrTx): Promise<boolean> {
  return VisitorAccountSettings.safeParse((await readServiceSettings(db, SERVICE)).settings).data?.enabled ?? false
}

// Visitors confirm their address by email: accounts need email, and email stays while they are on.
registerService({ name: SERVICE, enabled: isVisitorAccountsOn, dependsOn: ['email'] })

/** Whether accounts are on and email is ready. Permission `settings.read`. */
export async function getVisitorAccountSettings(ctx: ServiceContext): Promise<VisitorAccountSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  return { enabled: await isVisitorAccountsOn(ctx.db), emailReady: await isEmailConfigured(ctx.db) }
}

/**
 * Switches visitor accounts on or off. Permission `settings.update`. CONFLICT when switching on without email
 * (visitors confirm their address by email). Switching off keeps the accounts; nobody can sign in meanwhile.
 */
export async function updateVisitorAccountSettings(ctx: ServiceContext, input: z.input<typeof VisitorAccountSettings>): Promise<VisitorAccountSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const settings = parseInput(VisitorAccountSettings, input)
  if (settings.enabled && (await missingDependencies(ctx.db, SERVICE)).includes('email')) throw conflict('Set up email first: visitors confirm their address by email')
  // A plugin that is on and requires the users capability needs accounts (capability settings, decision 0008 point 1).
  if (!settings.enabled && (await neededBy(ctx.db, SERVICE)).plugins) throw conflict('Visitor accounts are still needed by a plugin with user roles or routes: switch it off first')
  await ctx.db.transaction(async (tx) => {
    await writeServiceSettings(tx, ctx, SERVICE, settings, {})
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'service', targetId: SERVICE, summary: `Switched visitor accounts ${settings.enabled ? 'on' : 'off'}` })
  })
  return getVisitorAccountSettings(ctx)
}

const toVisitor = (row: typeof visitorsTable.$inferSelect, sessions = 0): Visitor => ({
  id: row.id,
  name: row.name,
  email: row.email,
  emailVerified: row.emailVerified,
  sessions,
  createdAt: toIso(row.createdAt)
})

/** Active sessions per visitor. */
async function sessionCounts(db: DbOrTx, ids: string[], now = new Date()): Promise<Map<string, number>> {
  if (!ids.length) return new Map()
  const rows = await db.select({ id: visitorSessions.userId, value: count() }).from(visitorSessions)
    .where(and(inArray(visitorSessions.userId, ids), gt(visitorSessions.expiresAt, now)))
    .groupBy(visitorSessions.userId)
  return new Map(rows.map(row => [row.id, row.value]))
}

async function visitorRow(db: DbOrTx, id: string) {
  const key = normalizeUuid(id)
  const [row] = key ? await db.select().from(visitorsTable).where(eq(visitorsTable.id, key)) : []
  if (!row) throw notFound('Visitor not found')
  return row
}

/** Visitors, newest first, by name or email. Permission `private.read`. */
export async function listVisitors(ctx: ServiceContext, query: z.input<typeof VisitorListQuery>): Promise<Paginated<Visitor>> {
  assertCan(ctx.actor, 'private.read')
  const parsed = parseInput(VisitorListQuery, query)
  const where = parsed.search ? or(ilike(visitorsTable.name, likePattern(parsed.search)), ilike(visitorsTable.email, likePattern(parsed.search))) : undefined
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(visitorsTable).where(where).orderBy(desc(visitorsTable.createdAt), desc(visitorsTable.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(visitorsTable).where(where)
  ])
  const sessions = await sessionCounts(ctx.db, rows.map(row => row.id))
  return { items: rows.map(row => toVisitor(row, sessions.get(row.id) ?? 0)), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Helps a visitor: corrects their name. Permission `settings.update`. NOT_FOUND; VALIDATION for anything else, such as
 * confirming the address by hand (decision 0006: `sendVisitorPasswordLink` instead). Audited as `visitors.update`,
 * without the name or address.
 */
export async function updateVisitor(ctx: ServiceContext, id: string, input: z.input<typeof UpdateVisitorInput>): Promise<Visitor> {
  assertCan(ctx.actor, 'settings.update')
  const changes = parseInput(UpdateVisitorInput, input)
  const row = await visitorRow(ctx.db, id)
  const updated = await ctx.db.transaction(async (tx) => {
    const [after] = await tx.update(visitorsTable).set({ ...changes, updatedAt: new Date() }).where(eq(visitorsTable.id, row.id)).returning()
    await recordAudit(tx, ctx, { action: 'visitors.update', targetType: 'visitor', targetId: row.id, summary: 'Changed a visitor account', meta: { fields: Object.keys(changes) } })
    return after!
  })
  return toVisitor(updated, (await sessionCounts(ctx.db, [row.id])).get(row.id) ?? 0)
}

/**
 * Sends a visitor the confirmation email again. Permission `settings.update`. NOT_FOUND; CONFLICT when the address
 * is confirmed already. `send` is Better Auth's (the route passes it in: the link is signed by the visitor auth).
 */
export async function resendVisitorConfirmation(ctx: ServiceContext, id: string, send: (email: string) => Promise<void>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const row = await visitorRow(ctx.db, id)
  if (row.emailVerified) throw conflict('This address is confirmed already')
  await send(row.email)
  await recordAudit(ctx.db, ctx, { action: 'visitors.confirmation', targetType: 'visitor', targetId: row.id, summary: 'Sent a visitor the confirmation email again' })
}

/**
 * Sends a visitor a link to choose a password (decision 0006): Better Auth's reset email for the address. Once used it
 * confirms the address and ends every session of the account, so it also helps an owner who can't confirm (someone
 * else chose the account's password, or they forgot it). An admin never confirms an address by hand. Permission
 * `settings.update`. NOT_FOUND. `send` is Better Auth's (the route passes it in: the link is signed by the visitor
 * auth). Audited as `visitors.password-link`, without the address.
 */
export async function sendVisitorPasswordLink(ctx: ServiceContext, id: string, send: (email: string) => Promise<void>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const row = await visitorRow(ctx.db, id)
  await send(row.email)
  await recordAudit(ctx.db, ctx, { action: 'visitors.password-link', targetType: 'visitor', targetId: row.id, summary: 'Sent a visitor a link to choose a password' })
}

/** Ends every session of a visitor (signed in on a shared computer). Permission `settings.update`. NOT_FOUND. */
export async function signOutVisitor(ctx: ServiceContext, id: string): Promise<{ ended: number }> {
  assertCan(ctx.actor, 'settings.update')
  const row = await visitorRow(ctx.db, id)
  return ctx.db.transaction(async (tx) => {
    const ended = await tx.delete(visitorSessions).where(eq(visitorSessions.userId, row.id)).returning({ id: visitorSessions.id })
    await recordAudit(tx, ctx, { action: 'visitors.sign-out', targetType: 'visitor', targetId: row.id, summary: `Signed a visitor out everywhere (${ended.length} session(s))` })
    return { ended: ended.length }
  })
}

/** Deletes a visitor's account with its sessions (a GDPR request). Permission `settings.update`. NOT_FOUND. */
export async function deleteVisitor(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const key = normalizeUuid(id)
  await ctx.db.transaction(async (tx) => {
    const [deleted] = key ? await tx.delete(visitorsTable).where(eq(visitorsTable.id, key)).returning({ id: visitorsTable.id }) : []
    if (!deleted) throw notFound('Visitor not found')
    // What is kept by the account's id goes with it: plugins' kv for the user (decision 0018).
    await eraseAccountData(tx, [deleted.id])
    // No name or address in the audit log: the account is gone, its personal data should be too.
    await recordAudit(tx, ctx, { action: 'visitors.delete', targetType: 'visitor', targetId: deleted.id, summary: 'Deleted a visitor account' })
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
 * The language a visitor email is written in (known issue 3.7): the language of the page the visitor came from. The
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
 * Sends a visitor's confirmation, reset or existing-account email, in the language of the page they came from (`linkLanguage`), through the email service. A
 * failure is logged and not passed on: Better Auth would otherwise tell the visitor more than it should.
 */
export async function sendVisitorMail(ctx: ServiceContext, mail: VisitorMail): Promise<void> {
  try {
    const site = await readSiteSettings(ctx.db)
    const language = linkLanguage(mail.url, site.languages)
    const words = language.startsWith('nl') ? WORDS.nl : WORDS.en
    const siteName = settingsIn(site, language).siteName
    const text = words[mail.kind]
    const name = mail.name.replace(/[\r\n]+/g, ' ').trim()
    await sendEmail(ctx, { to: [mail.to], subject: text.subject(siteName).replace(/[\r\n]+/g, ' ').slice(0, 200), text: text.body(name, siteName, mail.url).join('\n') }, 'visitor-accounts', { link: true })
  } catch (error) {
    console.error(`[visitors] the ${mail.kind} email could not be sent`, error)
  }
}
