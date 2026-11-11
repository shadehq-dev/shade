/*
 * The kv provider's front door (decision 0004): plugins' key-value storage with atomic counters (decision 0010 point
 * 18), for both kinds of plugin. Its definition and privacy entry register from `manifest.ts`.
 */
export * from './kv.ts'
export * from './kv.sql.ts'
export { readAdminKvValue, writeAdminKvValue } from './admin-values.ts'
export { KV_PURGE_SCHEDULE, purgeExpiredKv, purgeKv, purgeKvKeys } from './purge.ts'
export { KvParamsSchema, kvCapability, type KvParams } from './manifest.ts'
