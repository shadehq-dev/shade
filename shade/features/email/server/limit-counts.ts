import { and, count, gte, inArray, sql } from 'drizzle-orm'
import { registerUsageCount } from '../../limits/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { emailLog } from './email.sql.ts'

/** The statuses of an email that went out (or is on its way); refused, blocked and limited ones never left. */
const SENT = ['sent', 'retrying', 'bounced', 'complained']

/** What counts toward the emails-per-day limit (decision 0045): emails sent since midnight in the site's time zone. */
registerUsageCount('emails-per-day', 'email', async (db, now) => {
  const { timeZone } = await readSiteSettings(db)
  const midnight = sql`(date_trunc('day', ${now.toISOString()}::timestamptz at time zone ${timeZone}) at time zone ${timeZone})`
  const [row] = await db.select({ value: count() }).from(emailLog).where(and(gte(emailLog.createdAt, midnight), inArray(emailLog.status, SENT)))
  return row?.value ?? 0
})
