import { registerRetention } from '../../../../features/retention/server/index.ts'
import { purgeFinishedJobs } from '../../../../kernel/queue/outbox.ts'
import { own } from './data.ts'

/*
 * What the queue keeps after a job (decision 0007 point 8): a finished job, done or given up, without its data, for 7 days by
 * default, then purged. Registered by the queue part about the kernel's outbox, so retention never reads its table.
 */
registerRetention({
  key: 'queue-jobs',
  label: 'retention.kinds.queueJobs',
  help: 'retention.kinds.queueJobsHelp',
  defaultDays: 7,
  minDays: 1,
  purge: own(purgeFinishedJobs)
})
