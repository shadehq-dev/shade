import { date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

/*
 * Site analytics (decision 0012): counts, not people. No cookies and no IP addresses are stored; a visitor is
 * recognised within one day only, by a keyed hash that changes every day and is deleted the day after.
 */

/**
 * Other sites whose page views SHADE counts (decision 0041): their own pages, with a script tag and this site's key.
 * Only hits sent from the registered origin count.
 */
export const analyticsSites = pgTable('analytics_sites', {
  id: id(),
  name: text('name').notNull(),
  /** `https://www.example.com`: hits must come from here. */
  origin: text('origin').notNull().unique(),
  /** Public: in the script tag. Names the site, proves nothing on its own (the origin does). */
  key: text('key').notNull().unique(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  lastHitAt: timestamp('last_hit_at', { withTimezone: true })
})

/** Page views and visitors per day and path; path `''` holds the whole site's totals. `site` `''` is SHADE's own. */
export const analyticsDaily = pgTable('analytics_daily', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  path: text('path').notNull(),
  views: integer('views').notNull().default(0),
  visitors: integer('visitors').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.site, t.day, t.path] })
])

/** Which visitors (daily hash) were seen on which path today: only to count each once. Kept for a day. */
export const analyticsSeen = pgTable('analytics_seen', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  hash: text('hash').notNull(),
  path: text('path').notNull()
}, t => [
  primaryKey({ columns: [t.site, t.day, t.hash, t.path] })
])

/** Views per day by the site that linked to the page (host name only). */
export const analyticsReferrers = pgTable('analytics_referrers', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  host: text('host').notNull(),
  views: integer('views').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.site, t.day, t.host] }),
  index('analytics_referrers_day_idx').on(t.day)
])
