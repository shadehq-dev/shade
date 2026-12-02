import { countUnfinishedJobs } from '../../../kernel/queue/outbox.ts'
import { registerUsageCount } from '../../limits/server/index.ts'

/** What counts toward the queued-jobs limit (decision 0004 point 15): jobs waiting or running, in the kernel's outbox. */
registerUsageCount('queued-jobs', 'queue', countUnfinishedJobs)
