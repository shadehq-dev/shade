import { eq, inArray, lt } from 'drizzle-orm'
import { toIso } from '../../../platform/service-helpers'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'
import { visitorMemberships, visitorSessions, visitorVerifications, visitors as visitorsTable } from './visitors.sql'
import './account-table'

/*
 * What visitor accounts keep about visitors, and for how long (decisions 0016, 0019, 0026). Registered by visitors
 * itself (cleanup step 5), so privacy and retention never read its tables.
 */

// Their visitor groups (decision 0070): which groups of which plugins, for which scope, and when. Kept while the
// account exists (they go with it, on delete cascade); a visitor can see and download them, and erasing removes them.
// Registered before the account, so the count says how many went.
registerPersonalData({
  key: 'visitor-groups',
  label: 'privacy.kinds.visitorGroups',
  find: async (ctx, email) => (await ctx.db.select({ group: visitorMemberships.groupName, scope: visitorMemberships.scope, createdAt: visitorMemberships.createdAt })
    .from(visitorMemberships).innerJoin(visitorsTable, eq(visitorsTable.id, visitorMemberships.visitorId)).where(eq(visitorsTable.email, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(visitorMemberships)
    .where(inArray(visitorMemberships.visitorId, ctx.db.select({ id: visitorsTable.id }).from(visitorsTable).where(eq(visitorsTable.email, email))))
    .returning({ id: visitorMemberships.id })).length
})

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
