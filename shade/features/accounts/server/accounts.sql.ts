import { sql } from 'drizzle-orm'
import { boolean, check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, markSecret, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../modules/team/team/server/index.ts'

/*
 * Accounts (decision 0010): a second Better Auth instance with its own tables and cookie, so an account can never
 * reach the admin. Its tables (`account_logins`, `account_sessions`, `account_credentials`, `account_verifications`) have the shapes
 * of the team's `auth_*` tables, under Better Auth's field names; only auth.ts (Better Auth itself) and auth-store.ts
 * write them.
 */

/** Accounts: people with an account on the site (customers, members). Never team members. */
export const accounts = pgTable('accounts', {
  id: id(),
  /** Stored lowercase. */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/**
 * Better Auth's own copy of an account (its "account"), by the account's id: the address and name it signs in by, kept in step
 * with `accounts` by auth-store.ts, and what only it keeps (`email_verified`: accounts sign in only after confirming their
 * address; `image`). Made with the account at sign-up.
 */
export const accountLogins = pgTable('account_logins', {
  id: uuid('id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  /** Lowercase, as the account's. */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const accountSessions = pgTable('account_sessions', {
  id: id(),
  token: text('token').notNull().unique(),
  accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('account_sessions_account_id_idx').on(t.accountId),
  index('account_sessions_expires_at_idx').on(t.expiresAt)
])
markSecret(accountSessions, ['token'])

/** Ways to sign in: `providerId = 'credential'` holds the password hash. */
export const accountCredentials = pgTable('account_credentials', {
  id: id(),
  providerAccountId: text('provider_account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('account_credentials_account_id_idx').on(t.accountId)
])
markSecret(accountCredentials, ['accessToken', 'refreshToken', 'idToken', 'password'])

/** One-time values: email confirmation and password reset links. */
export const accountVerifications = pgTable('account_verifications', {
  id: id(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('account_verifications_identifier_idx').on(t.identifier)
])
markSecret(accountVerifications, ['identifier', 'value'])

/**
 * Accounts' roles (decision 0009): which account has which module's role, for which scope. Core's own table, so a module
 * gives and takes roles only through `assignAccountRole` and admins on the account's screen. Read on every request of an account
 * route that needs an ability, never kept in the session: a role taken away counts at once.
 */
export const accountRoles = pgTable('account_roles', {
  id: id(),
  accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  /** `<module>:<role>`, so two modules never share a name. */
  role: text('role').notNull(),
  /** The id of a row of the role's scope table (a location, a team); null for a role without a scope. */
  scope: text('scope'),
  /**
   * The scope table it was given for, without the module's prefix (`locations`); null for a role without a scope. A
   * membership whose role has another scope (or none, or one now) since gives nothing and can only be taken.
   */
  scopeTable: text('scope_table'),
  /** The admin who gave it (null when an account did, or the admin was deleted). */
  givenByTeamMember: uuid('given_by_team_member').references(() => teamMembers.id, { onDelete: 'set null' }),
  /** The account who gave it, through a module's `accounts.roles.give` (null when an admin did, or that account is gone). */
  givenByAccount: uuid('given_by_account').references(() => accounts.id, { onDelete: 'set null' }),
  createdAt: createdAt()
}, t => [
  unique('account_roles_account_role_scope_key').on(t.accountId, t.role, t.scopeTable, t.scope).nullsNotDistinct(),
  check('account_roles_scope_table_check', sql`(${t.scope} is null) = (${t.scopeTable} is null)`),
  index('account_roles_role_idx').on(t.role)
])
