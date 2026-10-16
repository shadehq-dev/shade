import { and, eq, isNotNull, lt, sql } from 'drizzle-orm'
import { tables } from '../../../platform/db'
import { toIso } from '../../../platform/service-helpers'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'

/*
 * What users keep about editors, and for how long (decisions 0019, 0026): their accounts, what they did (the audit
 * log, found by their account), API tokens and sign-ins.
 * Registered by users itself (cleanup step 5), so privacy and retention never read its tables.
 */

// Editors' accounts: removed under Users (which keeps an admin), never from here.
registerPersonalData({
  key: 'editor-account',
  label: 'privacy.kinds.editorAccount',
  keepReason: 'privacy.kinds.editorAccountKept',
  find: async (ctx, email) => (await ctx.db.select({ name: tables.users.name, email: tables.users.email, role: tables.users.role, createdAt: tables.users.createdAt })
    .from(tables.users).where(eq(sql`lower(${tables.users.email})`, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

// What an editor did, by their account: the record of who changed what, kept for its retention period.
registerPersonalData({
  key: 'audit-log',
  label: 'privacy.kinds.auditLog',
  keepReason: 'privacy.kinds.auditLogKept',
  find: async (ctx, email) => (await ctx.db.select({ action: tables.auditLog.action, summary: tables.auditLog.summary, createdAt: tables.auditLog.createdAt })
    .from(tables.auditLog).innerJoin(tables.users, eq(tables.users.id, tables.auditLog.actorId))
    .where(eq(sql`lower(${tables.users.email})`, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

// An expired API token no longer works; it stays listed (marked expired) for a while, then goes.
registerRetention({
  key: 'expired-tokens',
  label: 'retention.kinds.expiredTokens',
  help: 'retention.kinds.expiredTokensHelp',
  defaultDays: 90,
  minDays: 1,
  purge: async (db, before) => (await db.delete(tables.apiTokens)
    .where(and(isNotNull(tables.apiTokens.expiresAt), lt(tables.apiTokens.expiresAt, before)))
    .returning({ id: tables.apiTokens.id })).length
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
    const sessions = await db.delete(tables.authSessions).where(lt(tables.authSessions.expiresAt, before)).returning({ id: tables.authSessions.id })
    const codes = await db.delete(tables.authVerifications).where(lt(tables.authVerifications.expiresAt, before)).returning({ id: tables.authVerifications.id })
    return sessions.length + codes.length
  }
})
