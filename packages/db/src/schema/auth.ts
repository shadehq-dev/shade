import { ApiTokenScope, Role, Via } from '@shadecms/schema'
import { boolean, index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, enumValues, id, updatedAt } from './_helpers'

export const roleEnum = pgEnum('role', enumValues(Role))
export const apiTokenScopeEnum = pgEnum('api_token_scope', enumValues(ApiTokenScope))
export const viaEnum = pgEnum('via', enumValues(Via))

export const users = pgTable('users', {
  id: id(),
  /** Stored lowercase (normalised by the `CreateUserInput` schema). */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: roleEnum('role').notNull(),
  /** `null` for users that only authenticate with API tokens (e.g. ai users). */
  passwordHash: text('password_hash'),
  active: boolean('active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const sessions = pgTable('sessions', {
  /** SHA-256 of the raw session token; the raw token only lives in the cookie. */
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: createdAt()
}, t => [
  index('sessions_user_id_idx').on(t.userId),
  index('sessions_expires_at_idx').on(t.expiresAt)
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
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: createdAt()
}, t => [
  index('api_tokens_user_id_idx').on(t.userId)
])

export const auditLog = pgTable('audit_log', {
  id: id(),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  actorName: text('actor_name'),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id'),
  summary: text('summary').notNull(),
  meta: jsonb('meta').$type<Record<string, unknown>>(),
  via: viaEnum('via').notNull(),
  createdAt: createdAt()
}, t => [
  index('audit_log_created_at_idx').on(t.createdAt),
  index('audit_log_actor_id_idx').on(t.actorId),
  index('audit_log_target_idx').on(t.targetType, t.targetId)
])
