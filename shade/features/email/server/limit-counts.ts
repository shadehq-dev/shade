import { and, count, eq, gte, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { registerUsageCount } from '../../limits/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { emailLog } from './email.sql.ts'

/** The statuses of an email that went out (or is on its way); refused, blocked and limited ones never left. */
const SENT = ['sent', 'retrying', 'bounced', 'complained']

/** What counts toward the emails-per-day limit (decision 0002 point 17): emails sent since midnight in the site's time zone. */
registerUsageCount('emails-per-day', 'email', async (db, now) => {
  const [row] = await db.select({ value: count() }).from(emailLog).where(and(gte(emailLog.createdAt, await midnight(db, now)), inArray(emailLog.status, SENT), eq(emailLog.kind, 'transactional')))
  return row?.value ?? 0
}, midnight)

/** The start of `now`'s day in the site's time zone: the period emails per day count in, and a snapshot before it is stale. */
async function midnight(db: DbOrTx, now: Date): Promise<Date> {
  const { timeZone } = await readSiteSettings(db)
  const [row] = await db.execute<{ at: string }>(sql`select (date_trunc('day', ${now.toISOString()}::timestamptz at time zone ${timeZone}) at time zone ${timeZone}) as at`)
  return new Date(row!.at)
}
