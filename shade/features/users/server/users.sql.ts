import { sql } from 'drizzle-orm'
import { boolean, check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'

/*
 * User accounts (decision 0006): a second Better Auth instance with its own tables and cookie, so a user can never
 * reach the admin. Its tables (`user_logins`, `user_sessions`, `user_accounts`, `user_verifications`) have the shapes
 * of the team's `auth_*` tables, under Better Auth's field names; only auth.ts (Better Auth itself) and auth-store.ts
 * write them.
 */

/** Users: people with an account on the site (customers, members). Never team members. */
export const users = pgTable('users', {
  id: id(),
  /** Stored lowercase. */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/**
 * Better Auth's own copy of a user (its "user"), by the account's id: the address and name it signs in by, kept in step
 * with `users` by auth-store.ts, and what only it keeps (`email_verified`: users sign in only after confirming their
 * address; `image`). Made with the account at sign-up.
 */
export const userLogins = pgTable('user_logins', {
  id: uuid('id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** Lowercase, as the account's. */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const userSessions = pgTable('user_sessions', {
  id: id(),
  token: text('token').notNull().unique(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('user_sessions_user_id_idx').on(t.userId),
  index('user_sessions_expires_at_idx').on(t.expiresAt)
])

/** Ways to sign in: `providerId = 'credential'` holds the password hash. */
export const userAccounts = pgTable('user_accounts', {
  id: id(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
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
  index('user_accounts_user_id_idx').on(t.userId)
])

/** One-time values: email confirmation and password reset links. */
export const userVerifications = pgTable('user_verifications', {
  id: id(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('user_verifications_identifier_idx').on(t.identifier)
])

/**
 * Users' roles (decision 0011): which user has which plugin's role, for which scope. Core's own table, so a plugin
 * gives and takes roles only through `assignUserRole` and admins on the user's screen. Read on every request of a user
 * route that needs an ability, never kept in the session: a role taken away counts at once.
 */
export const userMemberships = pgTable('user_memberships', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** `<plugin>:<role>`, so two plugins never share a name. */
  role: text('role').notNull(),
  /** The id of a row of the role's scope table (a location, a team); null for a role without a scope. */
  scope: text('scope'),
  /**
   * The scope table it was given for, without the plugin's prefix (`locations`); null for a role without a scope. A
   * membership whose role has another scope (or none, or one now) since gives nothing and can only be taken.
   */
  scopeTable: text('scope_table'),
  /** The admin who gave it (null when a user did, or the admin was deleted). */
  givenByTeamMember: uuid('given_by_team_member').references(() => teamMembers.id, { onDelete: 'set null' }),
  /** The user who gave it, through a plugin's `users.roles.give` (null when an admin did, or that account is gone). */
  givenByUser: uuid('given_by_user').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt()
}, t => [
  unique('user_memberships_user_role_scope_key').on(t.userId, t.role, t.scopeTable, t.scope).nullsNotDistinct(),
  check('user_memberships_scope_table_check', sql`(${t.scope} is null) = (${t.scopeTable} is null)`),
  index('user_memberships_role_idx').on(t.role)
])
