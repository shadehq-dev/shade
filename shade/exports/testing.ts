/*
 * `@shadestack/core/testing`: what only tests outside core use (step 4 of the inventory refactor, batch C3). The API's
 * tests and the browser tests' servers build fixtures straight on tables, call the services below a route and set the
 * permission, module and feature state the way a running instance would have it. Nothing here is for production code:
 * the API's sources and the admin's screens may not import this entry point (eslint.config.mjs, apps/dash's config).
 * The database helpers for tests stay in `@shadestack/core/db/testing`.
 */

// The modules' permissions are registered as at start (and kept by `resetPermissions`).
import './register-modules.ts'

// Tables the tests fill and read without a service in between.
export {
  accountCredentials, accountLogins, accountRoles, accounts, apiTokens, auditLog, backupRuns, dataMigrationsTable, errorLog,
  frontends, idempotencyKeys, maintenance, media, permissionRefusals, moduleBackups, moduleCapabilities, moduleFileData,
  moduleKvData, moduleOauthGrants, moduleOauthStates, moduleOutboundLimits, modulePackageFiles, modulePackages, moduleProcessStatus,
  moduleRefusals, modules, moduleStagedPackages, providerSettings, queueOutbox, teamCredentials, teamLinks, teamMembers,
  teamSessions, untrustedModules
} from './tables-all.ts'

// Permissions: the tests set the roles and the other actions by hand.
export { assertCan, customRoleOf, resetPermissions } from '../kernel/permissions.ts'
export { registerCollectionActions } from '../modules/content/entries/shared/permissions.ts'
export { roleGrants, setCustomRoles } from '../modules/team/team/shared/roles.ts'
export { registerCollections } from '../modules/content/entries/shared/registry.ts'

// Modules, features and maintenance: switched on and off without the admin.
export { defineModule } from '../kernel/modules/define.ts'
export { findVisitorRoute, visitorRouteList } from '../kernel/modules/loader.ts'
export { setInstalledModuleSwitch } from '../kernel/modules/switch.ts'
export { setModuleSwitch } from '../kernel/module-switch.ts'
export { setMaintenance } from '../kernel/maintenance.ts'
export { writeTar } from '../kernel/tar.ts'
export { stubModuleNetwork } from '../modules/packages/packages/server/network.ts'
export { installedModuleHealth } from '../modules/packages/packages/server/health.ts'
export { followPublicPaths } from '../modules/content/paths/server/moves.ts'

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
export { sendRealtimeMessage } from '../modules/realtime/realtime/server/sockets.ts'
export { sendRealtimeUpdate } from '../modules/realtime/realtime/server/updates.ts'

// Passwords, tokens and sign-in mail.
export { DEFAULT_PASSWORD_HASH_CONCURRENCY, hashPassword, passwordHashing, PASSWORD_HASH_LINE } from '../kernel/passwords.ts'
export { hashToken } from '../modules/team/team/server/crypto.ts'
export type { AccountMail } from '../modules/accounts/accounts/server/auth-common.ts'
export type { TokenCall } from '../modules/team/team/server/token-requests.ts'
export { checkAlerts } from '../modules/errors/errors/server/alerts.ts'

// The admin's host components and imports for module screens.
export { DASH_HOST_COMPONENTS, DASH_HOST_IMPORTS } from '../modules/packages/packages/shared/index.ts'

// The record entity of core's tests (RS5b): `test-entities.widgets`, for the browser tests' server to register too.
export { CREATE_WIDGETS_TABLE, widgetsEntity, widgetsTable } from '../test/testing/fixtures/entities.ts'

// The release keys (decision 0019 point 6.1, batch RS6a): tests put a test list in through the setter, so a production
// container has no way to add one. Never imported by a production entry point (the architecture test holds it).
export { parseReleaseKeysFile, setReleaseKeysForTesting, type ReleaseKey } from '../kernel/modules/release-keys.ts'
export { setImageRevocationsForTesting } from '../kernel/modules/catalogue-index.ts'
