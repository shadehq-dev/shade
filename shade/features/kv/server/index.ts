/*
 * The kv provider's front door (decision 0004): plugins' key-value storage with atomic counters (decision 0010 point
 * 18), for both kinds of plugin. Its definition and privacy entry register from `manifest.ts`.
 */
export * from './kv'
export * from './kv.sql'
export { KV_PURGE_SCHEDULE, purgeExpiredKv, purgeKv, purgeKvKeys } from './purge'
export { KvParamsSchema, kvCapability, type KvParams } from './manifest'
