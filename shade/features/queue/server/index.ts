/*
 * The queue's front door (decision 0004): core's queues, written in the change's transaction through the outbox and run
 * on the worker container role (decision 0010 point 19).
 */
// What the queue keeps after a job, and for how long (decision 0003 point 8).
import './kept-data.ts'
// What counts toward the queued-jobs limit (decision 0002 point 17).
import './limit-counts.ts'

export * from './queue.ts'
export { cancelPluginJob, enqueueJob, failedJobsOf, pluginJobQueue, pluginOfJobQueue, type PluginJob } from './plugin-jobs.ts'
