/*
 * `@shadestack/core/schema`: exactly the names something outside core imports through this entry point (step 4 of the
 * inventory refactor, batch C5): the API's input schemas, the admin's and the frontends' types and the browser tests. Core's
 * own files and the plugin SDK reach what they need by path. A name nothing outside imports stays out; a new import from
 * outside core adds its line here. What only tests use is in `./testing.ts`.
 */
// `ActionRegistry` stays: plugins widen it with `declare module '@shadestack/core/schema'` (see `kernel/actions.ts`).
export { type Action, type ActionRegistry } from '../kernel/actions.ts'
export { AuditQuery } from '../features/audit/shared/audit.ts'
// The team: sign-in, members, roles, groups.
export { ChangePasswordInput, ConfirmEmailChangeInput, CreateApiTokenInput, CreateTeamMemberInput, CurrentTeamMember, ForgotPasswordInput, LoginInput, Password, PasswordConfirmInput, RequestEmailChangeInput, ResetPasswordInput, SetOwnLocaleInput, TeamListQuery, TwoFactorCodeInput, UpdateOwnProfileInput, UpdateTeamMemberInput } from '../features/team/shared/auth.ts'
export { CreateCustomRoleInput, UpdateCustomRoleInput } from '../features/team/shared/roles.ts'
export { CreateTeamGroupInput, UpdateTeamGroupInput } from '../features/team/shared/groups.ts'
export { ConfirmTakeDataInput, TakeDataInput } from '../features/team/shared/take-data.ts'
// Shared building blocks: ids, lists, errors, the actor and content sources.
export { Actor, TeamRole, Via } from '../kernel/actor.ts'
export { ApiErrorBody, ErrorCode, Id, ImageValue, ListQuery, type Paginated, slugify, ValidationIssue } from '../kernel/common.ts'
export { ContentSource, ContentSources, withContentSources } from '../kernel/content-sources.ts'
// Entries, trash, media and the content the site reads.
export { CreateEntryInput, EntryGroupsInput, EntryListQuery, type PublishedEntry, PublishedEntryListQuery, PublishEntryInput, SaveEntryInput } from '../features/entries/shared/entries.ts'
export { TrashQuery } from '../features/trash/shared/trash.ts'
export { CropMediaInput, MAX_PLAYABLE_UPLOAD_BYTES, MAX_UPLOAD_BYTES, MediaListQuery, PublishedMedia, SVG_CSP, UpdateMediaInput } from '../features/media/shared/media.ts'
export { PublishedSiteData, PublishedSiteWords } from '../features/content-delivery/shared/public.ts'
export { resolveImage, type SiteValues } from '../features/content-delivery/shared/site-values.ts'
export { AiChangeQuery, RevertAiChangeQuery } from '../features/content-delivery/shared/ai-changes.ts'
export { FrontendInput, UpdateFrontendInput } from '../features/content-delivery/shared/frontends.ts'
export { type ContentPreview, ContentPreviewQuery, CreateEntryPreviewInput } from '../features/content-delivery/shared/previews.ts'
export { PurgeTargetInput, type PurgeTargetList, ReportFrontendBuildInput, ROUTES_CACHE_TAG } from '../features/content-delivery/shared/purge-targets.ts'
// Settings, features and maintenance.
export { UpdateSiteSettingsInput } from '../features/settings/shared/settings.ts'
export { SetFeatureInput } from '../features/settings/shared/features.ts'
export { type MaintenanceInfo, SetMaintenanceInput } from '../features/settings/shared/maintenance.ts'
export { type ThirdPartyLicence } from '../features/settings/shared/about.ts'
// Plugins: packages, the admin host and the trust approval.
export { type PluginInfo, SetPluginEnabledInput, TurnOffPluginInput, UninstallPluginInput, UpdatePluginSettingsInput } from '../features/plugin-manager/shared/plugins.ts'
export { InstallPluginInput, MAX_SANDBOX_PACKAGE_BYTES, RemoveUntrustedPluginInput, SaveUntrustedPluginPageInput, type UntrustedPluginPageLink, UntrustedPluginSettings } from '../features/plugin-manager/shared/untrusted.ts'
export { SetOutboundLimitInput } from '../features/plugin-manager/shared/outbound.ts'
export { MAX_PLUGIN_PACKAGE_BYTES, PluginPackageFile, type PluginPackageLeftOut, SHARED_MODULES } from '../features/plugin-manager/shared/packages.ts'
export { RetryOutsideServiceInput } from '../features/health/shared/health.ts'
export { InstallPluginPackageConsent, InstallPluginPackagesInput, MAX_PACKAGES_AT_ONCE, SetOptionalCapabilityInput, SwitchKeptPackageInput } from '../features/plugin-manager/shared/capabilities.ts'
export { ADMIN_HOST_GLOBAL, PLUGIN_ROOT_ATTRIBUTE, type PluginPackageAdmin, type PluginPackageSite, pluginPortalId } from '../features/plugin-manager/shared/admin-host.ts'
export { adminFilesOf, adminPartsView, hasAdminPlaces, type PluginAdmin, type PluginEntryColumnView, type PluginEntrySlotProps, type PluginEntrySlotView, type PluginPanelProps, type PluginWidgetSize, type PluginWidgetView, sidebarEntriesOf, sidebarGroupOf } from '../features/plugin-manager/shared/admin-parts.ts'
export { ApprovePluginInput, ReauthenticateForApprovalInput } from '../features/plugin-manager/shared/trust.ts'
// Data, paths, email, mailing lists and contacts.
export { DataItem, type DataResult, type ItemField } from '../features/data/shared/sources.ts'
export { PublishedPageSummary } from '../features/paths/shared/paths.ts'
export { BlockEmailAddressInput, EmailLogQuery, EmailSuppressionQuery, SendTestEmailInput, UpdateEmailSettingsInput } from '../features/email/shared/email.ts'
export { ResetEmailTemplateInput, SendEmailTemplateTestInput, UpdateEmailTemplateInput } from '../features/email/shared/templates.ts'
export { BulkSubscribersQuery } from '../business/mailing-lists/shared/mailing-lists.ts'
// Accounts, organisations, links and webhooks.
export { AccountListQuery, AccountNewPasswordInput, AccountPasswordInput, AccountPasswordResetInput, AccountSessionView, AccountSettings, AccountSignInInput, AccountSignUpInput, ConfirmAccountAddressInput, UpdateAccountInput } from '../features/accounts/shared/accounts.ts'
export { type AccountRoleGrant, GiveAccountRoleInput } from '../features/accounts/shared/roles.ts'
export { ChangeMembershipInput, ChangeOrganisationRoleInput, CreateOrganisationInput, InviteToOrganisationInput, MyOrganisation, MyOrganisationView, OrganisationKept, OrganisationListQuery, OrganisationRoles, RenameOrganisationInput, TeamCreateOrganisationInput } from '../features/accounts/shared/organisations.ts'
export { LinkInput, LinkView, RedeemLinkInput } from '../business/codes/shared/codes.ts'
export { ContactListQuery } from '../business/contacts/shared/contacts.ts'
export { UpdateWebhookEndpointInput, WebhookEndpointInput } from '../features/webhooks/shared/webhooks.ts'
// Channels, events, programs, retention, dashboard, consent and privacy.
export { ChannelInput, UpdateChannelInput } from '../features/channels/shared/channels.ts'
export { EventDeliveriesQuery } from '../features/events/shared/events.ts'
export { ApproveProgramInput, RegisterProgramInput } from '../features/programs/shared/programs.ts'
export { UpdateRetentionInput } from '../features/retention/shared/retention.ts'
export { type DashboardLayoutView, DashboardModule, DashboardScope, type EditedEntry, SaveDashboardLayoutInput } from '../features/dashboard/shared/dashboard.ts'
export { ConsentReceiptInput, ConsentReceiptLookup, PublishedConsentCategory } from '../features/consent/shared/consent.ts'
export { PersonQuery } from '../features/privacy/shared/privacy.ts'
// Errors, backups, limits, tax and ids.
export { type AdminPartKind, type BackgroundWorkStatus, ErrorListQuery, PluginPartErrorInput, ResolveErrorInput, SITE_ERROR_BODY_LIMIT, SiteErrorInput, UpdateAlertRulesInput } from '../features/errors/shared/errors.ts'
export { BackupManifest, UpdateBackupSettingsInput } from '../features/backups/shared/backups.ts'
export { type LimitName } from '../features/limits/shared/limits.ts'
export { VatNumberCheckInput, VatRateChange } from '../business/tax/shared/settings.ts'
export { type AccountId, toAccountId } from '../kernel/identity/ids.ts'
// Fields, search, locations and releases.
export { fieldShown } from '../fields/base.ts'
export { type FieldDescriptor } from '../fields/descriptor.ts'
export { LinkValue } from '../fields/values.ts'
export { type SearchHighlight, type SearchHit, SearchQuery, type SearchResult } from '../features/search/shared/search.ts'
export { LocationInput, UpdateLocationInput } from '../business/locations/shared/locations.ts'
export { PreviewUpdateInput, ReleaseFile, type UpdatePreview } from '../features/upgrades/shared/release.ts'
