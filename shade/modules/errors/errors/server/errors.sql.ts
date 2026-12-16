import { sql } from 'drizzle-orm'
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id } from '../../../../kernel/db/columns.ts'

/**
 * The error log (decision 0018): one row per group of the same error (its fingerprint), with a count and one
 * sample. Never a request's body, headers, cookies or the IP address; paths without their query string.
 */
export const errorLog = pgTable('error_log', {
  id: id(),
  /** The error's name and its top stack frames, normalised and hashed (`fingerprint.ts`). */
  fingerprint: text('fingerprint').notNull().unique(),
  /** `api`, `hook`, `job`, `sandbox`, `site` or `package:<name>`. */
  source: text('source').notNull(),
  /** `error` or `warning` (decision 0018 point 2): a warning never fires `new-error` or makes a module unhealthy. */
  level: text('level', { enum: ['error', 'warning'] }).notNull().default('error'),
  module: text('module'),
  /** The core feature whose schedule or queue failed (decision 0003 point 20.6), for its health; null for the rest. */
  feature: text('feature'),
  /** The hook or job it came from. */
  scope: text('scope'),
  /**
   * Who wrote the sample: `server` (SHADE's own capture points) or `browser` (a site's visitors, decision 0018; a
   * module's admin part in an editor's browser, decision 0018). A browser's name, message and stack are its own text,
   * or an attacker's: shown to admins on the Errors screen, never quoted in an alert or an email.
   */
  reported: text('reported').notNull().default('server'),
  name: text('name').notNull(),
  // The latest sample.
  message: text('message').notNull(),
  stack: text('stack'),
  requestId: text('request_id'),
  method: text('method'),
  path: text('path'),
  version: text('version').notNull(),
  /** The site build that wrote the latest sample (`release` of a site's report), null for the rest. */
  release: text('release'),
  count: integer('count').notNull().default(1),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  reopenedAt: timestamp('reopened_at', { withTimezone: true })
}, t => [
  index('error_log_last_seen_at_idx').on(t.lastSeenAt),
  index('error_log_first_seen_at_idx').on(t.firstSeenAt)
])

/** How often each group happened per hour: the Errors screen's count over time. */
export const errorLogHours = pgTable('error_log_hours', {
  groupId: uuid('group_id').notNull().references(() => errorLog.id, { onDelete: 'cascade' }),
  hour: timestamp('hour', { withTimezone: true }).notNull(),
  count: integer('count').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.groupId, t.hour] }),
  index('error_log_hours_hour_idx').on(t.hour)
])

/**
 * Permission refusals (`FORBIDDEN` from `assertCan`) per actor per hour, for the surge alert. The actor's id only,
 * no name: the Errors screen looks the account up.
 */
export const permissionRefusals = pgTable('permission_refusals', {
  actorId: uuid('actor_id').notNull(),
  hour: timestamp('hour', { withTimezone: true }).notNull(),
  count: integer('count').notNull().default(0),
  /** The last action refused, for the alert. */
  lastAction: text('last_action').notNull(),
  lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.actorId, t.hour] }),
  index('permission_refusals_hour_idx').on(t.hour)
])

/**
 * Permission refusals of a module acting as itself (decision 0011), per module per hour, for the module refusal alert.
 * Every module actor shares the system's id, so they are counted by the module's name instead.
 */
export const moduleRefusals = pgTable('module_refusals', {
  module: text('module').notNull(),
  hour: timestamp('hour', { withTimezone: true }).notNull(),
  count: integer('count').notNull().default(0),
  /** The last action refused, for the alert. */
  lastAction: text('last_action').notNull(),
  lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.module, t.hour] }),
  index('module_refusals_hour_idx').on(t.hour)
])

/** Security alerts: a rule that fired, at most one row (and one email) per rule per hour; repeats are counted. */
export const securityAlerts = pgTable('security_alerts', {
  id: id(),
  rule: text('rule').notNull(),
  count: integer('count').notNull().default(1),
  /** What it saw, in English, at most ten lines. */
  items: jsonb('items').$type<string[]>().notNull(),
  /**
   * The accounts it is about: who did what it saw and whom it was done to (the audit entries' actor and target user,
   * the refused account). How the Personal data screen finds an editor's alerts.
   */
  actorIds: uuid('actor_ids').array().notNull().default(sql`'{}'::uuid[]`),
  firstAt: timestamp('first_at', { withTimezone: true }).notNull().defaultNow(),
  lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
  emailedAt: timestamp('emailed_at', { withTimezone: true })
}, t => [
  index('security_alerts_rule_idx').on(t.rule, t.firstAt),
  index('security_alerts_last_at_idx').on(t.lastAt)
])
