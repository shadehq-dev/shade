import { sql } from 'drizzle-orm'
import { boolean, check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../platform/db/columns'
import { users } from '../../../platform/identity/identity.sql'

/*
 * Visitor accounts (decision 0016): a second Better Auth instance with its own tables and cookie, so a visitor
 * can never reach the admin. Same shapes as the editors' `auth_*` tables, under Better Auth's field names.
 */

/** People with an account on the site (customers, members). Never editors. */
export const visitors = pgTable('visitors', {
  id: id(),
  /** Stored lowercase. */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  /** Visitors sign in only after confirming their address. */
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const visitorSessions = pgTable('visitor_sessions', {
  id: id(),
  token: text('token').notNull().unique(),
  userId: uuid('visitor_id').notNull().references(() => visitors.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('visitor_sessions_visitor_id_idx').on(t.userId),
  index('visitor_sessions_expires_at_idx').on(t.expiresAt)
])

/** Ways to sign in: `providerId = 'credential'` holds the password hash. */
export const visitorAccounts = pgTable('visitor_accounts', {
  id: id(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: uuid('visitor_id').notNull().references(() => visitors.id, { onDelete: 'cascade' }),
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
  index('visitor_accounts_visitor_id_idx').on(t.userId)
])

/** One-time values: email confirmation and password reset links. */
export const visitorVerifications = pgTable('visitor_verifications', {
  id: id(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('visitor_verifications_identifier_idx').on(t.identifier)
])

/**
 * Visitors' groups (decision 0070): which visitor is in which plugin's group, for which scope. Core's own table, so a
 * plugin gives and takes groups only through `assignVisitorGroup` and admins on the visitor's screen. Read on every
 * request of a visitor route that needs an ability, never kept in the session: a group taken away counts at once.
 */
export const visitorMemberships = pgTable('visitor_memberships', {
  id: id(),
  visitorId: uuid('visitor_id').notNull().references(() => visitors.id, { onDelete: 'cascade' }),
  /** `<plugin>:<group>`, so two plugins never share a name. */
  groupName: text('group_name').notNull(),
  /** The id of a row of the group's scope table (a location, a team); null for a group without a scope. */
  scope: text('scope'),
  /**
   * The scope table it was given for, without the plugin's prefix (`locations`); null for a group without a scope. A
   * membership whose group has another scope (or none, or one now) since gives nothing and can only be taken.
   */
  scopeTable: text('scope_table'),
  /** The admin who gave it (null when a visitor did, or the admin was deleted). */
  givenByUser: uuid('given_by_user').references(() => users.id, { onDelete: 'set null' }),
  /** The visitor who gave it, through a plugin's `assigns` (null when an admin did, or that account is gone). */
  givenByVisitor: uuid('given_by_visitor').references(() => visitors.id, { onDelete: 'set null' }),
  createdAt: createdAt()
}, t => [
  unique('visitor_memberships_visitor_group_scope_key').on(t.visitorId, t.groupName, t.scopeTable, t.scope).nullsNotDistinct(),
  check('visitor_memberships_scope_table_check', sql`(${t.scope} is null) = (${t.scopeTable} is null)`),
  index('visitor_memberships_group_name_idx').on(t.groupName)
])
