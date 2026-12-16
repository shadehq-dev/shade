/*
 * `@shadestack/core/installed`: exactly the names something outside core imports through this entry point (step 4 of the
 * inventory refactor, batch C6): the API's module loading, routes, maintenance gate and console, and the admin's dev
 * module loader. Every feature's manifest part is loaded first (`modules-all.ts`, which core's tests and the module SDK
 * import for the whole set). A name nothing outside imports stays out; a new import from outside core adds its line
 * here. What only tests use is in `./testing.ts`.
 */
import './installed-all.ts'

// The secret columns of core's tables (the console's `schema --secrets`).
export { coreSecretColumns } from './installed-all.ts'

// The module contract: routes, accounts, rate limits and the module type.
export { ACCOUNT_ROUTE_IP_LIMIT, type AnyModule, DEFAULT_USER_RATE_LIMIT, type ModuleAccount, type ModuleRequest, type ModuleRoute, type ModuleRouteAuthKind, type ModuleRouteCache, REALTIME_TOPIC, routeAccountAbility, routeAuthKind, type ShadeModule } from '../kernel/modules/define.ts'
export { abilityRef } from '../kernel/modules/account-roles.ts'
export { type ModuleTrust, trustOf } from '../kernel/modules/trust.ts'
export { loadReleaseKeys, type ReleaseKey } from '../kernel/modules/release-keys.ts'
export { requiredModules, withRequirementsMet } from '../kernel/modules/requires.ts'
export { isInstalledModuleOn } from '../kernel/modules/switch.ts'
// The loader and dev modules.
export { applyModuleRowSecurity } from '../kernel/modules/row-tables.ts'
export { type BackgroundSchedule, folderProblems, installedModules, type LoadedModules, loadModules, matchModuleRoute, moduleMigrationSources, moduleProblems, reservedNames, setUntrustedModules, threadTaskOf, untrustedSchedules } from '../kernel/modules/loader.ts'
export { moduleContentSources } from '../modules/content/entries/server/index.ts'
export { type DevModule, devModuleFolders, devModulesRefusal, loadDevModules, withDevModules } from '../kernel/modules/dev.ts'
// Which core features are on (decision 0003 point 20.5): the API's route guards and followers read it.
export { assertModuleOn, moduleState, isModuleOn, moduleOfPart, knownModules, knownParts } from '../kernel/module-switch.ts'
export { isMaintenanceForced, isMaintenanceOn, isMaintenanceRefusal, MAINTENANCE_RETRY_AFTER_S, maintenanceRefusal, onMaintenanceChange, setMaintenanceForced } from '../kernel/maintenance.ts'
export { readTarHeader, TAR_BLOCK } from '../kernel/tar.ts'
export { activeMcpTools } from '../modules/ai/ai/server/index.ts'
