import { date, index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

/*
 * Site analytics (decision 0012): counts, not people. No cookies and no IP addresses are stored; a visitor is
 * recognised within one day only, by a keyed hash that changes every day and is deleted the day after.
 */

/** Page views and visitors per day and path; path `''` holds the whole site's totals. */
export const analyticsDaily = pgTable('analytics_daily', {
  day: date('day').notNull(),
  path: text('path').notNull(),
  views: integer('views').notNull().default(0),
  visitors: integer('visitors').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.day, t.path] })
])

/** Which visitors (daily hash) were seen on which path today: only to count each once. Kept for a day. */
export const analyticsSeen = pgTable('analytics_seen', {
  day: date('day').notNull(),
  hash: text('hash').notNull(),
  path: text('path').notNull()
}, t => [
  primaryKey({ columns: [t.day, t.hash, t.path] })
])

/** Views per day by the site that linked to the page (host name only). */
export const analyticsReferrers = pgTable('analytics_referrers', {
  day: date('day').notNull(),
  host: text('host').notNull(),
  views: integer('views').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.day, t.host] }),
  index('analytics_referrers_day_idx').on(t.day)
])
