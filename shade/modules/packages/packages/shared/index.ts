// The module manager's browser-safe front door (decision 0003): the inputs of its admin API, what a module package
// holds and its admin parts, as the schema entry point, the SDK and the testing helpers give them on.
export { type InstalledModuleInfo, SetModuleEnabledInput, TurnOffModuleInput, UninstallModuleInput, UpdateModuleSettingsInput } from './modules.ts'
export { InstallModuleInput, MAX_SANDBOX_PACKAGE_BYTES, RemoveUntrustedModuleInput, SaveUntrustedModulePageInput, type UntrustedModulePageLink, UntrustedModuleSettings } from './untrusted.ts'
export { SetOutboundLimitInput } from './outbound.ts'
export { MAX_PLUGIN_PACKAGE_BYTES, ModulePackageFile, ModulePackageFileRef, type ModuleFileContent, type ModulePackageLeftOut, type ResolvedModulePackage, SHARED_MODULES } from './packages.ts'
export { InstallModulePackageConsent, InstallModulePackagesInput, MAX_PACKAGES_AT_ONCE, SetOptionalCapabilityInput, SwitchKeptPackageInput } from './capabilities.ts'
export { DASH_HOST_COMPONENTS, DASH_HOST_GLOBAL, DASH_HOST_IMPORTS, MODULE_ROOT_ATTRIBUTE, type ModulePackageDash, type ModulePackageSite, modulePortalId } from './dash-host.ts'
export { dashFilesOf, dashPartsView, hasDashPlaces, type ModuleDash, type ModuleDashPage, type ModuleContactPanelProps, type ModuleEntryColumn, type ModuleEntryColumnValues, type ModuleEntryColumnView, type ModuleEntrySlot, type ModuleEntrySlotProps, type ModuleEntrySlotView, inboxItemsOf, type ModuleInboxItem, type ModuleInboxItems, type ModuleInboxSource, type ModuleInboxSourceView, type ModuleListAction, type ModuleOrganisationPanelProps, type ModulePanel, SEARCH_SOURCE_LIMIT, SEARCH_SOURCE_TIMEOUT_MS, searchItemsOf, type ModuleSearchItem, type ModuleSearchItems, type ModuleSearchSource, type ModuleSearchSourceView, type ModulePanelProps, type ModuleSettingsProps, type ModuleSettingsSection, type ModuleSidebarEntry, type ModuleSidebarGroup, type ModuleWidget, type ModuleWidgetSize, type ModuleWidgetView, sidebarEntriesOf, sidebarGroupOf } from './dash-parts.ts'
export { ApproveModuleInput, ReauthenticateForApprovalInput } from './trust.ts'
// The presets (batch RS6c): their manifests in the signed catalogue index, and what the install pipeline reports.
export { BARE_PRESET, PRESET_IDS, PresetManifest, presetPath, packagePath, CATALOGUE_INDEX_PATH, REVOCATIONS_PATH, type PresetId, type PresetInstallReport, type PresetPackage } from './preset.ts'
// The first run on the owner link (batch RS6d): the choice and what the screen shows.
export { FirstRunChoice, FIRST_RUN_LANGUAGES, type FirstRunPreset, type FirstRunOverview, type FirstRunResult } from './first-run.ts'
export { type CataloguePackage, type ModuleCatalogue, FinishModuleSetupInput } from './catalogue.ts'
export type { OAuthAccount, ModuleOAuthProvider } from './oauth.ts'
