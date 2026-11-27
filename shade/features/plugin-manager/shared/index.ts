// The plugin manager's browser-safe front door (decision 0003): the inputs of its admin API, what a plugin package
// holds and its admin parts, as the schema entry point, the SDK and the testing helpers give them on.
export { type PluginInfo, SetPluginEnabledInput, TurnOffPluginInput, UninstallPluginInput, UpdatePluginSettingsInput } from './plugins.ts'
export { InstallPluginInput, MAX_SANDBOX_PACKAGE_BYTES, RemoveUntrustedPluginInput, SaveUntrustedPluginPageInput, type UntrustedPluginPageLink, UntrustedPluginSettings } from './untrusted.ts'
export { SetOutboundLimitInput } from './outbound.ts'
export { MAX_PLUGIN_PACKAGE_BYTES, PluginPackageFile, type PluginPackageLeftOut, SHARED_MODULES } from './packages.ts'
export { InstallPluginPackageConsent, InstallPluginPackagesInput, MAX_PACKAGES_AT_ONCE, SetOptionalCapabilityInput, SwitchKeptPackageInput } from './capabilities.ts'
export { ADMIN_HOST_COMPONENTS, ADMIN_HOST_GLOBAL, ADMIN_HOST_IMPORTS, PLUGIN_ROOT_ATTRIBUTE, type PluginPackageAdmin, type PluginPackageSite, pluginPortalId } from './admin-host.ts'
export { adminFilesOf, adminPartsView, hasAdminPlaces, type PluginAdmin, type PluginAdminPage, type PluginContactPanelProps, type PluginEntryColumn, type PluginEntryColumnValues, type PluginEntryColumnView, type PluginEntrySlot, type PluginEntrySlotProps, type PluginEntrySlotView, inboxItemsOf, type PluginInboxItem, type PluginInboxItems, type PluginInboxSource, type PluginInboxSourceView, type PluginListAction, type PluginOrganisationPanelProps, type PluginPanel, SEARCH_SOURCE_LIMIT, SEARCH_SOURCE_TIMEOUT_MS, searchItemsOf, type PluginSearchItem, type PluginSearchItems, type PluginSearchSource, type PluginSearchSourceView, type PluginPanelProps, type PluginSettingsProps, type PluginSettingsSection, type PluginSidebarEntry, type PluginSidebarGroup, type PluginWidget, type PluginWidgetSize, type PluginWidgetView, sidebarEntriesOf, sidebarGroupOf } from './admin-parts.ts'
export { ApprovePluginInput, ReauthenticateForApprovalInput } from './trust.ts'
export type { OAuthAccount, PluginOAuthProvider } from './oauth.ts'
