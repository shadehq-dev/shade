import { and, count, eq, gte, inArray } from 'drizzle-orm'
import { registerUsageCount } from '../../limits/server/index.ts'
import { emailLog } from './email.sql.ts'
import { SENT_STATUSES, startOfSiteDay } from './today.ts'

/** What counts toward the emails-per-day limit (decision 0002 point 17): emails sent since midnight in the site's time zone. */
registerUsageCount('emails-per-day', 'email', async (db, now) => {
  const [row] = await db.select({ value: count() }).from(emailLog).where(and(gte(emailLog.createdAt, await startOfSiteDay(db, now)), inArray(emailLog.status, SENT_STATUSES), eq(emailLog.kind, 'transactional')))
  return row?.value ?? 0
}, startOfSiteDay)
