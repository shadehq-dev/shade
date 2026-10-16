import { lt } from 'drizzle-orm'
import { tables } from '../../../platform/db'
import { localParts } from '../../../platform/time'
import { registerRetention } from '../../retention/server'
import { readSiteSettings } from '../../settings/server'

/*
 * How long analytics keep what they count (decisions 0024, 0026). Registered by analytics itself (cleanup step 5),
 * so retention never reads its tables. Analytics keep no personal data: only counts and a day's hashes.
 */

// Analytics recognise a visitor for one day only (decision 0012). Earlier days' hashes go also on days without
// hits; `recordHit` only cleans up when a hit comes in.
registerRetention({
  key: 'analytics-visitors',
  label: 'retention.kinds.analyticsVisitors',
  help: 'retention.kinds.analyticsVisitorsHelp',
  defaultDays: 1,
  minDays: 1,
  fixed: true,
  purge: async (db, _before, now) => {
    const today = localParts(now, (await readSiteSettings(db)).timeZone).date
    return (await db.delete(tables.analyticsSeen).where(lt(tables.analyticsSeen.day, today)).returning({ day: tables.analyticsSeen.day })).length
  }
})

// Page views and referrers per day (decision 24): counts, no visitors, but they grow by a row per page per day.
registerRetention({
  key: 'analytics',
  label: 'retention.kinds.analytics',
  help: 'retention.kinds.analyticsHelp',
  defaultDays: 730,
  minDays: 90,
  purge: async (db, before) => {
    const day = localParts(before, (await readSiteSettings(db)).timeZone).date
    const daily = await db.delete(tables.analyticsDaily).where(lt(tables.analyticsDaily.day, day)).returning({ day: tables.analyticsDaily.day })
    const referrers = await db.delete(tables.analyticsReferrers).where(lt(tables.analyticsReferrers.day, day)).returning({ day: tables.analyticsReferrers.day })
    return daily.length + referrers.length
  }
})
