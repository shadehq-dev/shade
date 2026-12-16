import { and, count, gte, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { readSiteSettings } from '../../../modules/settings/settings/server/index.ts'
import { emailLog } from './email.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/** The statuses of an email that went out (or is on its way); refused, blocked and limited ones never left. */
export const SENT_STATUSES = ['sent', 'retrying', 'bounced', 'complained']

/** The start of `now`'s day in the site's time zone: the day emails per day count in. */
export async function startOfSiteDay(db: DbOrTx, now: Date): Promise<Date> {
  const { timeZone } = await readSiteSettings({ db })
  const [row] = await db.execute<{ at: string }>(sql`select (date_trunc('day', ${now.toISOString()}::timestamptz at time zone ${timeZone}) at time zone ${timeZone}) as at`)
  return new Date(row!.at)
}

/**
 * The emails sent and bounced since the start of the day in the site's time zone, bulk mail too, for the System status
 * page (decision 0018 point 11.8). A bounced or complained email was sent, so it counts in both.
 */
export async function emailsToday(ctx: DataContext, now: Date): Promise<{ since: Date, sent: number, bounced: number }> {
  const since = await startOfSiteDay(db(ctx), now)
  const rows = await db(ctx).select({ status: emailLog.status, value: count() }).from(emailLog)
    .where(and(gte(emailLog.createdAt, since), inArray(emailLog.status, SENT_STATUSES)))
    .groupBy(emailLog.status)
  const sent = rows.reduce((sum, row) => sum + row.value, 0)
  const bounced = rows.find(row => row.status === 'bounced')?.value ?? 0
  return { since, sent, bounced }
}
