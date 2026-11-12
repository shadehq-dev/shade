import { eq, inArray, lt } from 'drizzle-orm'
import { toIso } from '../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../privacy/server/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { userMemberships, userSessions, userVerifications, users } from './users.sql.ts'
import './account-table.ts'

/*
 * What user accounts keep about users, and for how long (decisions 0006, 0018). Registered by users
 * itself (cleanup step 5), so privacy and retention never read its tables.
 */

// Their user roles (decision 0011): which roles of which plugins, for which scope, and when. Kept while the
// account exists (they go with it, on delete cascade); a user can see and download them, and erasing removes them.
// Registered before the account, so the count says how many went.
registerPersonalData({
  key: 'user-roles',
  label: 'privacy.kinds.userRoles',
  find: async (ctx, email) => (await ctx.db.select({ role: userMemberships.role, scope: userMemberships.scope, createdAt: userMemberships.createdAt })
    .from(userMemberships).innerJoin(users, eq(users.id, userMemberships.userId)).where(eq(users.email, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(userMemberships)
    .where(inArray(userMemberships.userId, ctx.db.select({ id: users.id }).from(users).where(eq(users.email, email))))
    .returning({ id: userMemberships.id })).length
})

registerPersonalData({
  key: 'user-account',
  label: 'privacy.kinds.userAccount',
  // Deleting the account cascades to plugins' rows that refer to it: theirs are erased first (review F2).
  accounts: true,
  find: async (ctx, email) => (await ctx.db.select({ name: users.name, email: users.email, emailVerified: users.emailVerified, createdAt: users.createdAt })
    .from(users).where(eq(users.email, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  // Sessions and sign-in records go with the account (on delete cascade).
  erase: async (ctx, email) => (await ctx.db.delete(users).where(eq(users.email, email)).returning({ id: users.id })).length
})

// Users' sessions and sign-in codes: Better Auth refuses expired ones but never deletes them, and they hold an IP
// address and a browser.
registerRetention({
  key: 'expired-user-sessions',
  label: 'retention.kinds.expiredUserSessions',
  help: 'retention.kinds.expiredUserSessionsHelp',
  defaultDays: 1,
  minDays: 1,
  purge: async (db, before) => {
    const sessions = await db.delete(userSessions).where(lt(userSessions.expiresAt, before)).returning({ id: userSessions.id })
    const codes = await db.delete(userVerifications).where(lt(userVerifications.expiresAt, before)).returning({ id: userVerifications.id })
    return sessions.length + codes.length
  }
})
