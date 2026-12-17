import { and, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { setEditorLanguages } from '../../../../modules/email/email/server/index.ts'
import { registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { findAuditEntries } from '../../../audit/audit/server/index.ts'
import { apiTokens, teamLinks } from './team.sql.ts'
import { purgeExpiredSignIns } from './auth-store.ts'
import { purgeTokenRequests } from './token-requests.ts'
import { teamMembers } from './identity.sql.ts'
import { db, own } from './data.ts'

/*
 * What the team part keeps about team members, and for how long (decision 0017): their accounts, what they did (the
 * audit log, found by their account), API tokens and sign-ins; and the admin language they chose, for email.
 * Registered by the team part itself (cleanup step 5), so privacy and retention never read its tables.
 */

// Editors' accounts: removed under Team members (which keeps an admin), never from here.
registerPersonalData({
  key: 'editor-account',
  label: 'privacy.kinds.editorAccount',
  keepReason: 'privacy.kinds.editorAccountKept',
  find: async (ctx, email) => (await db(ctx).select({ name: teamMembers.name, email: teamMembers.email, role: teamMembers.role, createdAt: teamMembers.createdAt })
    .from(teamMembers).where(eq(sql`lower(${teamMembers.email})`, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

// What an editor did, by their account: the record of who changed what, kept for its retention period. Failed
// sign-ins with the address are found too (decision 0018), whether or not it is an account's.
registerPersonalData({
  key: 'audit-log',
  label: 'privacy.kinds.auditLog',
  keepReason: 'privacy.kinds.auditLogKept',
  find: async (ctx, email) => {
    const [account] = await db(ctx).select({ id: teamMembers.id }).from(teamMembers).where(eq(sql`lower(${teamMembers.email})`, email))
    const own = account ? await findAuditEntries(ctx, { filter: { actorId: account.id } }) : []
    const failed = await findAuditEntries(ctx, { filter: { all: [{ action: 'team.login-failed' }, { meta: ['email'], equals: email }] } })
    return [...own, ...failed].map(({ action, summary, createdAt }) => ({ action, summary, createdAt: toIso(createdAt) }))
  }
})

// An expired API token no longer works; it stays listed (marked expired) for a while, then goes.
registerRetention({
  key: 'expired-tokens',
  label: 'retention.kinds.expiredTokens',
  help: 'retention.kinds.expiredTokensHelp',
  defaultDays: 90,
  minDays: 1,
  purge: own(async (db, before) => (await db.delete(apiTokens)
    .where(and(isNotNull(apiTokens.expiresAt), lt(apiTokens.expiresAt, before)))
    .returning({ id: apiTokens.id })).length)
})

// A token's recent calls (decision 0010 point 14): the route, status and duration, with the client as a keyed hash.
// A log for spotting misuse, so a month by default and a week at least, like the error log.
registerRetention({
  key: 'token-requests',
  label: 'retention.kinds.tokenRequests',
  help: 'retention.kinds.tokenRequestsHelp',
  defaultDays: 30,
  minDays: 7,
  purge: own(purgeTokenRequests)
})

// Editors' sessions, sign-in codes and links (decision 0010): Better Auth refuses expired ones but never deletes them,
// and sessions hold an IP address and a browser.
registerRetention({
  key: 'expired-sessions',
  label: 'retention.kinds.expiredSessions',
  help: 'retention.kinds.expiredSessionsHelp',
  defaultDays: 1,
  minDays: 1,
  purge: own(async (db, before) => {
    const links = await db.delete(teamLinks).where(lt(teamLinks.expiresAt, before)).returning({ id: teamLinks.id })
    return await purgeExpiredSignIns(db, before) + links.length
  })
})

// The admin language an editor chose, so emails to the business are written in it (decision 0017).
const chosen = (locale: string | null) => (locale === 'nl' || locale === 'en' ? locale : null)
setEditorLanguages({
  byEmail: own(async (db, emails) => new Map(emails.length
    ? (await db.select({ email: teamMembers.email, locale: teamMembers.locale }).from(teamMembers).where(inArray(teamMembers.email, [...emails])))
        .flatMap(teamMember => (chosen(teamMember.locale) ? [[teamMember.email, chosen(teamMember.locale)!] as const] : []))
    : [])),
  byId: own(async (db, id) => chosen((await db.select({ locale: teamMembers.locale }).from(teamMembers).where(eq(teamMembers.id, id)))[0]?.locale ?? null)),
  addressOf: own(async (db, id) => (await db.select({ email: teamMembers.email }).from(teamMembers).where(and(eq(teamMembers.id, id), eq(teamMembers.active, true))))[0]?.email ?? null)
})
