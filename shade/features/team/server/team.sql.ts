import { ApiTokenKind } from '../shared/auth.ts'
import { boolean, index, integer, jsonb, pgEnum, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, enumValues, id, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'

export const apiTokenKindEnum = pgEnum('api_token_kind', enumValues(ApiTokenKind))

/*
 * Better Auth's tables (decision 0006), under its field names. Better Auth answers "who is this"; roles,
 * permissions and the audit log stay SHADE's own.
 */

/** Signed-in editors. The cookie carries the token, signed with APP_SECRET. */
export const authSessions = pgTable('auth_sessions', {
  id: id(),
  token: text('token').notNull().unique(),
  userId: uuid('user_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('auth_sessions_user_id_idx').on(t.userId),
  index('auth_sessions_expires_at_idx').on(t.expiresAt)
])

/** Ways to sign in: `providerId = 'credential'` holds the password hash (scrypt, see crypto.ts). */
export const authAccounts = pgTable('auth_accounts', {
  id: id(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: uuid('user_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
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
  index('auth_accounts_user_id_idx').on(t.userId)
])

/** One-time values (email verification, password reset links). */
export const authVerifications = pgTable('auth_verifications', {
  id: id(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('auth_verifications_identifier_idx').on(t.identifier)
])

/** Two-factor secrets (TOTP, encrypted with APP_SECRET) and backup codes, one row per editor who set it up. */
export const authTwoFactors = pgTable('auth_two_factors', {
  id: id(),
  secret: text('secret').notNull(),
  backupCodes: text('backup_codes').notNull(),
  userId: uuid('user_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  verified: boolean('verified').notNull().default(true),
  failedVerificationCount: integer('failed_verification_count').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true })
}, t => [
  index('auth_two_factors_user_id_idx').on(t.userId),
  index('auth_two_factors_secret_idx').on(t.secret)
])

/** Passkeys (WebAuthn credentials) editors registered to sign in without a password. */
export const authPasskeys = pgTable('auth_passkeys', {
  id: id(),
  name: text('name'),
  publicKey: text('public_key').notNull(),
  userId: uuid('user_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  credentialID: text('credential_id').notNull(),
  counter: integer('counter').notNull(),
  deviceType: text('device_type').notNull(),
  backedUp: boolean('backed_up').notNull(),
  transports: text('transports'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  aaguid: text('aaguid')
}, t => [
  index('auth_passkeys_user_id_idx').on(t.userId),
  index('auth_passkeys_credential_id_idx').on(t.credentialID)
])

export const apiTokens = pgTable('api_tokens', {
  id: id(),
  /** The team member the token belongs to. */
  teamMemberId: uuid('team_member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** SHA-256 of the raw token. */
  tokenHash: text('token_hash').notNull().unique(),
  /** First characters of the raw token, for display. */
  prefix: text('prefix').notNull(),
  kind: apiTokenKindEnum('kind').notNull(),
  /** A data token's collections and access (decision 0006); `{}` for other kinds. */
  grants: jsonb('grants').$type<Record<string, 'read' | 'write'>>().notNull().default({}),
  /** A program token's actions (what its approved declaration uses, decision 0002 point 14) or an automation token's (chosen when it is made, decision 0006 point 12); `[]` for other kinds. */
  actions: jsonb('actions').$type<string[]>().notNull().default([]),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: createdAt()
}, t => [
  index('api_tokens_team_member_id_idx').on(t.teamMemberId)
])

/**
 * A token's recent calls (decision 0006 point 12): when, the method, the route's pattern (never the path with its ids or
 * its query string), the status, how long it took and the client as a keyed hash (`clientKey`), never the IP. Written in
 * batches (`createTokenRequestLog`), at most `TOKEN_REQUESTS_KEPT` per token, purged by retention (`token-requests`) and
 * gone with the token.
 */
export const apiTokenRequests = pgTable('api_token_requests', {
  id: id(),
  tokenId: uuid('token_id').notNull().references(() => apiTokens.id, { onDelete: 'cascade' }),
  at: timestamp('at', { withTimezone: true }).notNull(),
  method: text('method').notNull(),
  route: text('route').notNull(),
  status: smallint('status').notNull(),
  durationMs: integer('duration_ms').notNull(),
  clientKey: text('client_key')
}, t => [
  index('api_token_requests_token_id_at_idx').on(t.tokenId, t.at),
  index('api_token_requests_at_idx').on(t.at)
])
