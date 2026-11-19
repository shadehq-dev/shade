import { eq, inArray } from 'drizzle-orm'
import { toIso } from '../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../privacy/server/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { accountRoles, accounts } from './accounts.sql.ts'
import { confirmedAmong, purgeExpiredAccountSignIns } from './auth-store.ts'
import './account-table.ts'

/*
 * What accounts keep about accounts, and for how long (decisions 0006, 0018). Registered by accounts
 * itself (cleanup step 5), so privacy and retention never read its tables.
 */

// Their account roles (decision 0011): which roles of which plugins, for which scope, and when. Kept while the
// account exists (they go with it, on delete cascade); an account can see and download them, and erasing removes them.
// Registered before the account, so the count says how many went.
registerPersonalData({
  key: 'account-roles',
  label: 'privacy.kinds.accountRoles',
  find: async (ctx, email) => (await ctx.db.select({ role: accountRoles.role, scope: accountRoles.scope, createdAt: accountRoles.createdAt })
    .from(accountRoles).innerJoin(accounts, eq(accounts.id, accountRoles.accountId)).where(eq(accounts.email, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(accountRoles)
    .where(inArray(accountRoles.accountId, ctx.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, email))))
    .returning({ id: accountRoles.id })).length
})

registerPersonalData({
  key: 'account-account',
  label: 'privacy.kinds.accountAccount',
  // Deleting the account cascades to plugins' rows that refer to it: theirs are erased first (review F2).
  accounts: true,
  find: async (ctx, email) => {
    const rows = await ctx.db.select({ id: accounts.id, name: accounts.name, email: accounts.email, createdAt: accounts.createdAt }).from(accounts).where(eq(accounts.email, email))
    const confirmed = await confirmedAmong(ctx.db, rows.map(row => row.id))
    return rows.map(({ id, ...row }) => ({ ...row, emailVerified: confirmed.has(id), createdAt: toIso(row.createdAt) }))
  },
  // Sessions and sign-in records go with the account (on delete cascade).
  erase: async (ctx, email) => (await ctx.db.delete(accounts).where(eq(accounts.email, email)).returning({ id: accounts.id })).length
})

// Accounts' sessions and sign-in codes: Better Auth refuses expired ones but never deletes them, and they hold an IP
// address and a browser.
registerRetention({
  key: 'expired-account-sessions',
  label: 'retention.kinds.expiredAccountSessions',
  help: 'retention.kinds.expiredAccountSessionsHelp',
  defaultDays: 1,
  minDays: 1,
  purge: async (db, before) => {
    return purgeExpiredAccountSignIns(db, before)
  }
})
