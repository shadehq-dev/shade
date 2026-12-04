/*
 * The kv provider's front door (decision 0003): modules' key-value storage with atomic counters (decision 0013 point
 * 18), for both kinds of module. Its definition and privacy entry register from `manifest.ts`.
 */
export * from './kv.ts'
export { readAdminKvValue, writeAdminKvValue } from './admin-values.ts'
export { KV_PURGE_SCHEDULE } from './purge.ts'
