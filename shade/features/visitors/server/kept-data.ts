import { eq, lt } from 'drizzle-orm'
import { toIso } from '../../../platform/service-helpers'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'
import { visitorSessions, visitorVerifications, visitors as visitorsTable } from './visitors.sql'
import './account-table'

/*
 * What visitor accounts keep about visitors, and for how long (decisions 0016, 0019, 0026). Registered by visitors
 * itself (cleanup step 5), so privacy and retention never read its tables.
 */

registerPersonalData({
  key: 'visitor-account',
  label: 'privacy.kinds.visitorAccount',
  find: async (ctx, email) => (await ctx.db.select({ name: visitorsTable.name, email: visitorsTable.email, emailVerified: visitorsTable.emailVerified, createdAt: visitorsTable.createdAt })
    .from(visitorsTable).where(eq(visitorsTable.email, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  // Sessions and sign-in records go with the account (on delete cascade).
  erase: async (ctx, email) => (await ctx.db.delete(visitorsTable).where(eq(visitorsTable.email, email)).returning({ id: visitorsTable.id })).length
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
    const sessions = await db.delete(visitorSessions).where(lt(visitorSessions.expiresAt, before)).returning({ id: visitorSessions.id })
    const codes = await db.delete(visitorVerifications).where(lt(visitorVerifications.expiresAt, before)).returning({ id: visitorVerifications.id })
    return sessions.length + codes.length
  }
})
