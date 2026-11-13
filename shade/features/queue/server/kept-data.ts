import { and, isNotNull, lt } from 'drizzle-orm'
import { registerRetention } from '../../retention/server/index.ts'
import { queueOutbox } from './queue.sql.ts'

/*
 * What the queue keeps after a job (decision 0003 point 8): a finished job, done or given up, without its data, for 7 days by
 * default, then purged. Registered by the queue itself (cleanup step 5), so retention never reads its table.
 */
registerRetention({
  key: 'queue-jobs',
  label: 'retention.kinds.queueJobs',
  help: 'retention.kinds.queueJobsHelp',
  defaultDays: 7,
  minDays: 1,
  purge: async (db, before) => (await db.delete(queueOutbox)
    .where(and(isNotNull(queueOutbox.finishedAt), lt(queueOutbox.finishedAt, before)))
    .returning({ id: queueOutbox.id })).length
})
