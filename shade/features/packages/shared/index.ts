// The module manager's browser-safe front door (decision 0003): the inputs of its admin API, what a module package
// holds and its admin parts, as the schema entry point, the SDK and the testing helpers give them on.
export { type InstalledModuleInfo, SetModuleEnabledInput, TurnOffModuleInput, UninstallModuleInput, UpdateModuleSettingsInput } from './modules.ts'
export { InstallModuleInput, MAX_SANDBOX_PACKAGE_BYTES, RemoveUntrustedModuleInput, SaveUntrustedModulePageInput, type UntrustedModulePageLink, UntrustedModuleSettings } from './untrusted.ts'
export { SetOutboundLimitInput } from './outbound.ts'
export { MAX_PLUGIN_PACKAGE_BYTES, ModulePackageFile, type ModulePackageLeftOut, SHARED_MODULES } from './packages.ts'
export { InstallModulePackageConsent, InstallModulePackagesInput, MAX_PACKAGES_AT_ONCE, SetOptionalCapabilityInput, SwitchKeptPackageInput } from './capabilities.ts'
export { ADMIN_HOST_COMPONENTS, ADMIN_HOST_GLOBAL, ADMIN_HOST_IMPORTS, MODULE_ROOT_ATTRIBUTE, type ModulePackageAdmin, type ModulePackageSite, modulePortalId } from './admin-host.ts'
export { adminFilesOf, adminPartsView, hasAdminPlaces, type ModuleAdmin, type ModuleAdminPage, type ModuleContactPanelProps, type ModuleEntryColumn, type ModuleEntryColumnValues, type ModuleEntryColumnView, type ModuleEntrySlot, type ModuleEntrySlotProps, type ModuleEntrySlotView, inboxItemsOf, type ModuleInboxItem, type ModuleInboxItems, type ModuleInboxSource, type ModuleInboxSourceView, type ModuleListAction, type ModuleOrganisationPanelProps, type ModulePanel, SEARCH_SOURCE_LIMIT, SEARCH_SOURCE_TIMEOUT_MS, searchItemsOf, type ModuleSearchItem, type ModuleSearchItems, type ModuleSearchSource, type ModuleSearchSourceView, type ModulePanelProps, type ModuleSettingsProps, type ModuleSettingsSection, type ModuleSidebarEntry, type ModuleSidebarGroup, type ModuleWidget, type ModuleWidgetSize, type ModuleWidgetView, sidebarEntriesOf, sidebarGroupOf } from './admin-parts.ts'
export { ApproveModuleInput, ReauthenticateForApprovalInput } from './trust.ts'
// The flavours (batch RS6c): their manifests in the signed catalogue index, and what the install pipeline reports.
export { BARE_FLAVOUR, FLAVOUR_IDS, FlavourManifest, flavourPath, packagePath, CATALOGUE_INDEX_PATH, REVOCATIONS_PATH, type FlavourId, type FlavourInstallReport, type FlavourPackage } from './flavour.ts'
// The first run on the owner link (batch RS6d): the choice and what the screen shows.
export { FirstRunChoice, FIRST_RUN_LANGUAGES, type FirstRunFlavour, type FirstRunOverview, type FirstRunResult } from './first-run.ts'
export { type CataloguePackage, type ModuleCatalogue, FinishModuleSetupInput } from './catalogue.ts'
export type { OAuthAccount, ModuleOAuthProvider } from './oauth.ts'
