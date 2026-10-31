/*
 * The queue's front door (decision 0004): core's queues, written in the change's transaction through the outbox and run
 * on the worker container role (decision 0010 point 19).
 */
export * from './queue'
export * from './queue.sql'
