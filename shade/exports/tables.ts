/*
 * `@shadestack/core/tables`: exactly the tables something outside core imports through this entry point (step 4 of the
 * inventory refactor, batch C6): the API's console commands (`doctor`, `plugins`, `create-token`). A table nothing
 * outside imports stays out; a new import from outside core adds its line here. Every table in one object is
 * `./tables-all.ts` (core's tests, the module SDK's testing helper); what only tests use is in `./testing.ts`.
 */
export { modules } from '../modules/packages/packages/server/modules.sql.ts'
export { providerSettings } from '../kernel/providers/providers.sql.ts'
export { teamMembers } from '../modules/team/team/server/identity.sql.ts'
export { webhookEndpoints } from '../modules/webhooks/webhooks/server/webhooks.sql.ts'
