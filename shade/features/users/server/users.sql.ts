import { ApiTokenScope, Role, Via } from '../shared/auth'
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, enumValues, id, updatedAt } from '../../../platform/db/columns'

export const roleEnum = pgEnum('role', enumValues(Role))
export const apiTokenScopeEnum = pgEnum('api_token_scope', enumValues(ApiTokenScope))
export const viaEnum = pgEnum('via', enumValues(Via))

/**
 * Custom roles (decision 0036): a named set of actions an admin chose on the Roles screen. An editor with one has
 * exactly these actions instead of the editor defaults.
 */
export const customRoles = pgTable('custom_roles', {
  /** `blog-editor`. */
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  actions: jsonb('actions').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const users = pgTable('users', {
  id: id(),
  /** Stored lowercase (normalised by the `CreateUserInput` schema). */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: roleEnum('role').notNull(),
  /** Editors only: a custom role whose actions replace the editor defaults (decision 0036). */
  customRole: text('custom_role').references(() => customRoles.key, { onDelete: 'restrict', onUpdate: 'cascade' }),
  active: boolean('active').notNull().default(true),
  /** Better Auth: verified email address. Editors are created by admins, so this starts false and is informational. */
  emailVerified: boolean('email_verified').notNull().default(false),
  /** Better Auth: avatar URL (unused by the admin so far). */
  image: text('image'),
  /** Better Auth two-factor plugin: true once the editor confirmed their authenticator app. */
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** The admin language the editor chose (`en`, `nl`); emails to them use it. Null until they choose. */
  locale: text('locale'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/*
 * Better Auth's tables (decision 0016), under its field names. Better Auth answers "who is this"; roles,
 * permissions and the audit log stay SHADE's own.
 */

/** Signed-in editors. The cookie carries the token, signed with APP_SECRET. */
export const authSessions = pgTable('auth_sessions', {
  id: id(),
  token: text('token').notNull().unique(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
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
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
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
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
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
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** SHA-256 of the raw token. */
  tokenHash: text('token_hash').notNull().unique(),
  /** First characters of the raw token, for display. */
  prefix: text('prefix').notNull(),
  scope: apiTokenScopeEnum('scope').notNull(),
  /** A data token's collections and access (decision 0041); `{}` for other scopes. */
  grants: jsonb('grants').$type<Record<string, 'read' | 'write'>>().notNull().default({}),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: createdAt()
}, t => [
  index('api_tokens_user_id_idx').on(t.userId)
])
