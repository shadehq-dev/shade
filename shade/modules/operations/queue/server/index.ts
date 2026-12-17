/*
 * The queue part's front door (decision 0003), in the operations module: the console's report and cancelling of jobs,
 * and what the queue registers about the kernel's outbox. The queues themselves, the outbox and its relay are the
 * kernel's (`kernel/queue/`, decision 0019 point 1.1).
 */
// What the queue keeps after a job, and for how long (decision 0007 point 8).
import './kept-data.ts'
// What counts toward the queued-jobs limit (decision 0004 point 15).
import './limit-counts.ts'

export { type FailedJob, type PendingJob, type QueueCounts, type QueueReport, readQueueReport } from './report.ts'
export { cancelQueuedJob } from './cancel.ts'
