import { count, isNull } from 'drizzle-orm'
import { registerUsageCount } from '../../limits/server/index.ts'
import { queueOutbox } from './queue.sql.ts'

/** What counts toward the queued-jobs limit (decision 0004 point 15): jobs waiting or running, on the outbox's partial index. */
registerUsageCount('queued-jobs', 'queue', async (db) => {
  const [row] = await db.select({ value: count() }).from(queueOutbox).where(isNull(queueOutbox.finishedAt))
  return row?.value ?? 0
})
