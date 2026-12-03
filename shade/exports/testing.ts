/*
 * `@shadestack/core/testing`: what only tests outside core use (step 4 of the inventory refactor, batch C3). The API's
 * tests and the browser tests' servers build fixtures straight on tables, call the services below a route and set the
 * permission, plugin and feature state the way a running instance would have it. Nothing here is for production code:
 * the API's sources and the admin's screens may not import this entry point (eslint.config.mjs, apps/admin's config).
 * The database helpers for tests stay in `@shadestack/core/db/testing`.
 */

// The modules' permissions are registered as at start (and kept by `resetPermissions`).
import './register-modules.ts'

// Tables the tests fill and read without a service in between.
export {
  accountCredentials, accountLogins, accountRoles, accounts, apiTokens, auditLog, backupRuns, dataMigrationsTable, errorLog,
  frontends, idempotencyKeys, maintenance, media, permissionRefusals, pluginBackups, pluginCapabilities, pluginFileData,
  pluginKvData, pluginOauthGrants, pluginOauthStates, pluginOutboundLimits, pluginPackages, pluginProcessStatus,
  pluginRefusals, plugins, pluginStagedPackages, providerSettings, queueOutbox, teamCredentials, teamLinks, teamMembers,
  teamSessions, untrustedPlugins
} from './tables-all.ts'

// Permissions: the tests set the roles and the other actions by hand.
export { assertCan, customRoleOf, resetPermissions } from '../kernel/permissions.ts'
export { registerCollectionActions } from '../features/entries/shared/permissions.ts'
export { roleGrants, setCustomRoles } from '../features/team/shared/roles.ts'
export { registerCollections } from '../features/entries/shared/registry.ts'

// Plugins, features and maintenance: switched on and off without the admin.
export { definePlugin } from '../kernel/plugins/define.ts'
export { findVisitorRoute, visitorRouteList } from '../kernel/plugins/loader.ts'
export { setPluginSwitch } from '../kernel/plugins/switch.ts'
export { setModuleSwitch } from '../kernel/module-switch.ts'
export { setMaintenance } from '../kernel/maintenance.ts'
export { writeTar } from '../kernel/tar.ts'
export { stubPluginNetwork } from '../features/plugin-manager/server/network.ts'
export { pluginHealth } from '../features/plugin-manager/server/health.ts'
export { followPublicPaths } from '../features/paths/server/moves.ts'

// Time, coordination, connections and tracing.
export { manualClock, memoryCoordination, type ManualClock, type MemoryCoordination } from '../kernel/coordination/memory.ts'
export { SAFETY_REREAD_MS } from '../kernel/coordination/follow.ts'
export { ConnectionLimitError, ConnectionManager, localConnectionLimiter, type ConnectionManagerOptions } from '../kernel/connections.ts'
export type { ConnectionOptions } from '../kernel/ports.ts'
export { breakerUnavailable } from '../kernel/breaker.ts'
export { currentTraceId, currentTraceParent, isTracing } from '../kernel/trace.ts'
export { inTransaction } from '../kernel/context.ts'
export { asOwner } from '../kernel/data/scoped.ts'
export { INTERNAL_NETWORKS } from '../kernel/internal-networks.ts'
export { sendRealtimeMessage } from '../features/realtime/server/sockets.ts'
export { sendRealtimeUpdate } from '../features/realtime/server/updates.ts'

// Passwords, tokens and sign-in mail.
export { DEFAULT_PASSWORD_HASH_CONCURRENCY, hashPassword, passwordHashing, PASSWORD_HASH_LINE } from '../kernel/passwords.ts'
export { hashToken } from '../features/team/server/crypto.ts'
export type { AccountMail } from '../features/accounts/server/auth-common.ts'
export type { TokenCall } from '../features/team/server/token-requests.ts'
export { checkAlerts } from '../features/errors/server/alerts.ts'

// The admin's host components and imports for plugin screens.
export { ADMIN_HOST_COMPONENTS, ADMIN_HOST_IMPORTS } from '../features/plugin-manager/shared/index.ts'
