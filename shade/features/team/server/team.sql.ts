import { ApiTokenKind } from '../shared/auth.ts'
import { boolean, index, integer, jsonb, pgEnum, pgTable, smallint, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { createdAt, enumValues, id, markSecret, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'

export const apiTokenKindEnum = pgEnum('api_token_kind', enumValues(ApiTokenKind))
/** What a row of `team_links` is (`teamLinks`). */
export const teamLinkKindEnum = pgEnum('team_link_kind', ['password', 'email', 'passkey'])

/*
 * Better Auth's tables (decision 0006), under its field names. Better Auth answers "who is this"; roles,
 * permissions and the audit log stay SHADE's own. Only auth.ts (Better Auth itself) and auth-store.ts write them.
 */

/**
 * Better Auth's own copy of a team member who can sign in (its "team member"), by the member's id: the address and name it
 * signs in by, kept in step with `team_members` by auth-store.ts, and what only Better Auth needs (`email_verified`,
 * `image`, two-factor's `two_factor_enabled`). Made when the member gets a password.
 */
export const teamLogins = pgTable('team_logins', {
  id: uuid('id').primaryKey().references(() => teamMembers.id, { onDelete: 'cascade' }),
  /** Lowercase, as the member's. */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  /** True once the member confirmed their authenticator app (Better Auth's two-factor plugin). */
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/** Signed-in editors. The cookie carries the token, signed with APP_SECRET. */
export const teamSessions = pgTable('team_sessions', {
  id: id(),
  token: text('token').notNull().unique(),
  memberId: uuid('member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('team_sessions_member_id_idx').on(t.memberId),
  index('team_sessions_expires_at_idx').on(t.expiresAt)
])
markSecret(teamSessions, ['token'])

/** Ways to sign in: `providerId = 'credential'` holds the password hash (scrypt, see crypto.ts). */
export const teamCredentials = pgTable('team_credentials', {
  id: id(),
  providerAccountId: text('provider_account_id').notNull(),
  providerId: text('provider_id').notNull(),
  memberId: uuid('member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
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
  index('team_credentials_member_id_idx').on(t.memberId)
])
markSecret(teamCredentials, ['accessToken', 'refreshToken', 'idToken', 'password'])

/** Better Auth's one-time values (its own; SHADE's links are in `team_links`). */
export const teamVerifications = pgTable('team_verifications', {
  id: id(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('team_verifications_identifier_idx').on(t.identifier)
])
markSecret(teamVerifications, ['identifier', 'value'])

/** Two-factor secrets (TOTP, encrypted with APP_SECRET) and backup codes, one row per editor who set it up. */
export const teamTwoFactors = pgTable('team_two_factors', {
  id: id(),
  secret: text('secret').notNull(),
  backupCodes: text('backup_codes').notNull(),
  memberId: uuid('member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  verified: boolean('verified').notNull().default(true),
  failedVerificationCount: integer('failed_verification_count').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true })
}, t => [
  index('team_two_factors_member_id_idx').on(t.memberId),
  index('team_two_factors_secret_idx').on(t.secret)
])
markSecret(teamTwoFactors, ['secret', 'backupCodes'])

/** Passkeys (WebAuthn credentials) editors registered to sign in without a password. */
export const teamPasskeys = pgTable('team_passkeys', {
  id: id(),
  name: text('name'),
  publicKey: text('public_key').notNull(),
  memberId: uuid('member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  credentialID: text('credential_id').notNull(),
  counter: integer('counter').notNull(),
  deviceType: text('device_type').notNull(),
  backedUp: boolean('backed_up').notNull(),
  transports: text('transports'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  aaguid: text('aaguid')
}, t => [
  index('team_passkeys_member_id_idx').on(t.memberId),
  index('team_passkeys_credential_id_idx').on(t.credentialID)
])

/**
 * SHADE's own one-time values for the team (decision 0006), never Better Auth's: an emailed link to choose a password
 * (`password`: an invitation or a reset) or to confirm a new address (`email`, with `new_email`), by the SHA-256 of its
 * token; and a session's leave to add a passkey (`passkey`), by the session's id, for five minutes.
 */
export const teamLinks = pgTable('team_links', {
  id: id(),
  kind: teamLinkKindEnum('kind').notNull(),
  /** The SHA-256 of a link's token, or the session's id of a leave to add a passkey. */
  key: text('key').notNull(),
  memberId: uuid('member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  /** The address an `email` link changes to. */
  newEmail: text('new_email'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt()
}, t => [
  unique('team_links_kind_key_key').on(t.kind, t.key),
  index('team_links_member_id_idx').on(t.memberId),
  index('team_links_expires_at_idx').on(t.expiresAt)
])
markSecret(teamLinks, ['key'])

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
markSecret(apiTokens, ['tokenHash'])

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
