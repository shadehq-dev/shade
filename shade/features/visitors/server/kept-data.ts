import { eq, lt } from 'drizzle-orm'
import { tables } from '../../../platform/db'
import { toIso } from '../../../platform/service-helpers'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'

/*
 * What visitor accounts keep about visitors, and for how long (decisions 0016, 0019, 0026). Registered by visitors
 * itself (cleanup step 5), so privacy and retention never read its tables.
 */

registerPersonalData({
  key: 'visitor-account',
  label: 'privacy.kinds.visitorAccount',
  find: async (ctx, email) => (await ctx.db.select({ name: tables.visitors.name, email: tables.visitors.email, emailVerified: tables.visitors.emailVerified, createdAt: tables.visitors.createdAt })
    .from(tables.visitors).where(eq(tables.visitors.email, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  // Sessions and sign-in records go with the account (on delete cascade).
  erase: async (ctx, email) => (await ctx.db.delete(tables.visitors).where(eq(tables.visitors.email, email)).returning({ id: tables.visitors.id })).length
})

// Visitors' sessions and sign-in codes: Better Auth refuses expired ones but never deletes them, and they hold an IP
// address and a browser.
registerRetention({
  key: 'expired-visitor-sessions',
  label: 'retention.kinds.expiredVisitorSessions',
  help: 'retention.kinds.expiredVisitorSessionsHelp',
  defaultDays: 1,
  minDays: 1,
  purge: async (db, before) => {
    const sessions = await db.delete(tables.visitorSessions).where(lt(tables.visitorSessions.expiresAt, before)).returning({ id: tables.visitorSessions.id })
    const codes = await db.delete(tables.visitorVerifications).where(lt(tables.visitorVerifications.expiresAt, before)).returning({ id: tables.visitorVerifications.id })
    return sessions.length + codes.length
  }
})
