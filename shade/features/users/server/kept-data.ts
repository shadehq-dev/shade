import { and, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm'
import { toIso } from '../../../platform/service-helpers'
import { setEditorLanguages } from '../../email/server'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'
import { auditLog } from '../../audit/server'
import { apiTokens, authSessions, authVerifications } from './users.sql'
import { users as usersTable } from '../../../platform/identity/identity.sql'

/*
 * What users keep about editors, and for how long (decisions 0019, 0026): their accounts, what they did (the audit
 * log, found by their account), API tokens and sign-ins; and the admin language they chose, for email.
 * Registered by users itself (cleanup step 5), so privacy and retention never read its tables.
 */

// Editors' accounts: removed under Users (which keeps an admin), never from here.
registerPersonalData({
  key: 'editor-account',
  label: 'privacy.kinds.editorAccount',
  keepReason: 'privacy.kinds.editorAccountKept',
  find: async (ctx, email) => (await ctx.db.select({ name: usersTable.name, email: usersTable.email, role: usersTable.role, createdAt: usersTable.createdAt })
    .from(usersTable).where(eq(sql`lower(${usersTable.email})`, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

// What an editor did, by their account: the record of who changed what, kept for its retention period. Failed
// sign-ins with the address are found too (decision 0054), whether or not it is an account's.
registerPersonalData({
  key: 'audit-log',
  label: 'privacy.kinds.auditLog',
  keepReason: 'privacy.kinds.auditLogKept',
  find: async (ctx, email) => {
    const own = await ctx.db.select({ action: auditLog.action, summary: auditLog.summary, createdAt: auditLog.createdAt })
      .from(auditLog).innerJoin(usersTable, eq(usersTable.id, auditLog.actorId))
      .where(eq(sql`lower(${usersTable.email})`, email))
    const failed = await ctx.db.select({ action: auditLog.action, summary: auditLog.summary, createdAt: auditLog.createdAt })
      .from(auditLog).where(and(eq(auditLog.action, 'users.login-failed'), eq(sql`${auditLog.meta}->>'email'`, email)))
    return [...own, ...failed].map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
  }
})

// An expired API token no longer works; it stays listed (marked expired) for a while, then goes.
registerRetention({
  key: 'expired-tokens',
  label: 'retention.kinds.expiredTokens',
  help: 'retention.kinds.expiredTokensHelp',
  defaultDays: 90,
  minDays: 1,
  purge: async (db, before) => (await db.delete(apiTokens)
    .where(and(isNotNull(apiTokens.expiresAt), lt(apiTokens.expiresAt, before)))
    .returning({ id: apiTokens.id })).length
})

// Editors' sessions and sign-in codes (decision 0016): Better Auth refuses expired ones but never deletes them, and
// they hold an IP address and a browser.
registerRetention({
  key: 'expired-sessions',
  label: 'retention.kinds.expiredSessions',
  help: 'retention.kinds.expiredSessionsHelp',
  defaultDays: 1,
  minDays: 1,
  purge: async (db, before) => {
    const sessions = await db.delete(authSessions).where(lt(authSessions.expiresAt, before)).returning({ id: authSessions.id })
    const codes = await db.delete(authVerifications).where(lt(authVerifications.expiresAt, before)).returning({ id: authVerifications.id })
    return sessions.length + codes.length
  }
})

// The admin language an editor chose, so emails to the business are written in it (decision 0019).
const chosen = (locale: string | null) => (locale === 'nl' || locale === 'en' ? locale : null)
setEditorLanguages({
  byEmail: async (db, emails) => new Map(emails.length
    ? (await db.select({ email: usersTable.email, locale: usersTable.locale }).from(usersTable).where(inArray(usersTable.email, [...emails])))
        .flatMap(user => (chosen(user.locale) ? [[user.email, chosen(user.locale)!] as const] : []))
    : []),
  byId: async (db, id) => chosen((await db.select({ locale: usersTable.locale }).from(usersTable).where(eq(usersTable.id, id)))[0]?.locale ?? null)
})
