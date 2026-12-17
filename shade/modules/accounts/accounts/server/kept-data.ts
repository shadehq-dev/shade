import { asc, eq, inArray } from 'drizzle-orm'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { registerAccountData, registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { accountRoles, accounts } from './accounts.sql.ts'
import { leaveAllOrganisations } from './organisation-members.ts'
import { organisationInvites, organisationMembers, organisations } from './organisations.sql.ts'
import { confirmedAmong, purgeExpiredAccountSignIns } from './auth-store.ts'
import './account-table.ts'
import { db, own } from './data.ts'

/*
 * What accounts keep about accounts, and for how long (decisions 0010, 0017). Registered by accounts
 * itself (cleanup step 5), so privacy and retention never read its tables.
 */

// Their account roles (decision 0009): which roles of which modules, for which scope, and when. Kept while the
// account exists (they go with it, on delete cascade); an account can see and download them, and erasing removes them.
// Registered before the account, so the count says how many went.
registerPersonalData({
  key: 'account-roles',
  label: 'privacy.kinds.accountRoles',
  find: async (ctx, email) => (await db(ctx).select({ role: accountRoles.role, scope: accountRoles.scope, createdAt: accountRoles.createdAt })
    .from(accountRoles).innerJoin(accounts, eq(accounts.id, accountRoles.accountId)).where(eq(accounts.email, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await db(ctx).delete(accountRoles)
    .where(inArray(accountRoles.accountId, db(ctx).select({ id: accounts.id }).from(accounts).where(eq(accounts.email, email))))
    .returning({ id: accountRoles.id })).length
})

// The organisations they belong to, and their Membership in each (decision 0009 point 23.6): found, exported and erased
// with the account, by its id. Erasing ends the memberships the way a deleted account does: the next in rank becomes
// owner, and an organisation left with nobody is deleted. What the organisation owns stays with it.
registerAccountData({
  key: 'organisation-memberships',
  label: 'privacy.kinds.organisationMemberships',
  find: own(async (db, accountIds) => (await db.select({ organisation: organisations.name, rank: organisationMembers.rank, since: organisationMembers.createdAt })
    .from(organisationMembers).innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
    .where(inArray(organisationMembers.accountId, [...accountIds])).orderBy(asc(organisations.name)))
    .map(row => ({ ...row, since: toIso(row.since) }))),
  erase: own(async (db, accountIds) => leaveAllOrganisations(db, accountIds))
})

// Invitations to an address (decision 0009 point 24): the address and the organisation, until accepted, withdrawn or
// erased.
registerPersonalData({
  key: 'organisation-invites',
  label: 'privacy.kinds.organisationInvites',
  find: async (ctx, email) => (await db(ctx).select({ organisation: organisations.name, rank: organisationInvites.rank, expiresAt: organisationInvites.expiresAt, createdAt: organisationInvites.createdAt })
    .from(organisationInvites).innerJoin(organisations, eq(organisations.id, organisationInvites.organisationId))
    .where(eq(organisationInvites.email, email)))
    .map(row => ({ ...row, expiresAt: toIso(row.expiresAt), createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await db(ctx).delete(organisationInvites).where(eq(organisationInvites.email, email)).returning({ id: organisationInvites.id })).length
})

registerPersonalData({
  key: 'account-account',
  label: 'privacy.kinds.accountAccount',
  // Deleting the account cascades to modules' rows that refer to it: theirs are erased first (review F2).
  accounts: true,
  find: async (ctx, email) => {
    const rows = await db(ctx).select({ id: accounts.id, name: accounts.name, email: accounts.email, createdAt: accounts.createdAt }).from(accounts).where(eq(accounts.email, email))
    const confirmed = await confirmedAmong(db(ctx), rows.map(row => row.id))
    return rows.map(({ id, ...row }) => ({ ...row, emailVerified: confirmed.has(id), createdAt: toIso(row.createdAt) }))
  },
  // Sessions and sign-in records go with the account (on delete cascade).
  erase: async (ctx, email) => (await db(ctx).delete(accounts).where(eq(accounts.email, email)).returning({ id: accounts.id })).length
})

// Accounts' sessions and sign-in codes: Better Auth refuses expired ones but never deletes them, and they hold an IP
// address and a browser.
registerRetention({
  key: 'expired-account-sessions',
  label: 'retention.kinds.expiredAccountSessions',
  help: 'retention.kinds.expiredAccountSessionsHelp',
  defaultDays: 1,
  minDays: 1,
  purge: own(async (db, before) => {
    return purgeExpiredAccountSignIns(db, before)
  })
})
