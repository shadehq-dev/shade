/*
 * What other workspace packages use from the API. Until the admin is served as static files by the API (decision
 * 0033, step 2), the admin's Nuxt server mounts this app (apps/admin/server/app/instance.ts).
 */
export { createApp } from './bootstrap/app'
export { createRuntime, type Runtime } from './bootstrap/runtime'
export { start } from './bootstrap/start'
export { loadConfig, type Config } from './config'
export type { AppEnv } from './http/env'
