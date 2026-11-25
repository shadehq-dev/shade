/*
 * `@shadestack/core/tables`: exactly the tables something outside core imports through this entry point (step 4 of the
 * inventory refactor, batch C6): the API's console commands (`doctor`, `plugins`, `create-token`). A table nothing
 * outside imports stays out; a new import from outside core adds its line here. Every table in one object is
 * `./tables-all.ts` (core's tests, the plugin SDK's testing helper); what only tests use is in `./testing.ts`.
 */
export { plugins } from '../features/plugin-manager/server/plugins.sql.ts'
export { providerSettings } from '../features/providers/server/providers.sql.ts'
export { teamMembers } from '../kernel/identity/identity.sql.ts'
export { webhookEndpoints } from '../features/webhooks/server/webhooks.sql.ts'
