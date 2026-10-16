import { lt } from 'drizzle-orm'
import { localParts } from '../../../platform/time'
import { registerRetention } from '../../retention/server'
import { readSiteSettings } from '../../settings/server'
import { analyticsDaily, analyticsReferrers, analyticsSeen } from './analytics.sql'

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
    return (await db.delete(analyticsSeen).where(lt(analyticsSeen.day, today)).returning({ day: analyticsSeen.day })).length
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
    const daily = await db.delete(analyticsDaily).where(lt(analyticsDaily.day, day)).returning({ day: analyticsDaily.day })
    const referrers = await db.delete(analyticsReferrers).where(lt(analyticsReferrers.day, day)).returning({ day: analyticsReferrers.day })
    return daily.length + referrers.length
  }
})
