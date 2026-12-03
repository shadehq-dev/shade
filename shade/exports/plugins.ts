/*
 * `@shadestack/core/plugins`: exactly the names something outside core imports through this entry point (step 4 of the
 * inventory refactor, batch C6): the API's plugin loading, routes, maintenance gate and console, and the admin's dev
 * plugin loader. Every feature's manifest part is loaded first (`plugins-all.ts`, which core's tests and the plugin SDK
 * import for the whole set). A name nothing outside imports stays out; a new import from outside core adds its line
 * here. What only tests use is in `./testing.ts`.
 */
import './plugins-all.ts'

// The secret columns of core's tables (the console's `schema --secrets`).
export { coreSecretColumns } from './plugins-all.ts'

// The plugin contract: routes, accounts, rate limits and the plugin type.
export { ACCOUNT_ROUTE_IP_LIMIT, type AnyPlugin, DEFAULT_USER_RATE_LIMIT, type PluginAccount, type PluginRequest, type PluginRoute, type PluginRouteAuthKind, type PluginRouteCache, REALTIME_TOPIC, routeAccountAbility, routeAuthKind, type ShadePlugin } from '../kernel/plugins/define.ts'
export { abilityRef } from '../kernel/plugins/account-roles.ts'
export { type PluginTrust, trustOf } from '../kernel/plugins/trust.ts'
export { requiredPlugins, withRequirementsMet } from '../kernel/plugins/requires.ts'
export { isPluginOn } from '../kernel/plugins/switch.ts'
// The loader and dev plugins.
export { applyPluginRowSecurity } from '../kernel/plugins/row-tables.ts'
export { type BackgroundSchedule, folderProblems, installedPlugins, type LoadedPlugins, loadPlugins, matchPluginRoute, pluginContentSources, pluginMigrationSources, pluginProblems, reservedNames, setUntrustedPlugins, threadTaskOf, untrustedSchedules } from '../kernel/plugins/loader.ts'
export { type DevPlugin, devPluginFolders, devPluginsRefusal, loadDevPlugins, withDevPlugins } from '../kernel/plugins/dev.ts'
// Which core features are on (decision 0003 point 20.5): the API's route guards and followers read it.
export { assertModuleOn, moduleState, isModuleOn, moduleOfPart, knownModules, knownParts } from '../kernel/module-switch.ts'
export { isMaintenanceForced, isMaintenanceOn, isMaintenanceRefusal, MAINTENANCE_RETRY_AFTER_S, maintenanceRefusal, onMaintenanceChange, setMaintenanceForced } from '../kernel/maintenance.ts'
export { readTarHeader, TAR_BLOCK } from '../kernel/tar.ts'
export { activeMcpTools } from '../features/ai/server/index.ts'
