/*
 * `@shadestack/core/schema`: exactly the names something outside core imports through this entry point (step 4 of the
 * inventory refactor, batch C5): the API's input schemas, the admin's and the frontends' types and the browser tests. Core's
 * own files and the module SDK reach what they need by path. A name nothing outside imports stays out; a new import from
 * outside core adds its line here. What only tests use is in `./testing.ts`.
 */
// `ActionRegistry` stays: modules widen it with `declare module '@shadestack/core/schema'` (see `kernel/actions.ts`).
export { type Action, type ActionRegistry } from '../kernel/actions.ts'
export { AuditQuery } from '../modules/audit/audit/shared/audit.ts'
// The team: sign-in, members, roles, groups.
export { ChangePasswordInput, ConfirmEmailChangeInput, CreateApiTokenInput, CreateTeamMemberInput, CurrentTeamMember, ForgotPasswordInput, LoginInput, OwnerSetupInput, Password, PasswordConfirmInput, RequestEmailChangeInput, ResetPasswordInput, SetOwnLocaleInput, TeamListQuery, TwoFactorCodeInput, UpdateOwnProfileInput, UpdateTeamMemberInput } from '../modules/team/team/shared/auth.ts'
export { CreateCustomRoleInput, UpdateCustomRoleInput } from '../modules/team/team/shared/roles.ts'
export { CreateTeamGroupInput, UpdateTeamGroupInput } from '../modules/team/team/shared/groups.ts'
export { ConfirmTakeDataInput, TakeDataInput, type TakeDataFactors, type TakeDataResult } from '../modules/team/team/shared/take-data.ts'
// Shared building blocks: ids, lists, errors, the actor and content sources.
export { Actor, TeamRole, Via } from '../kernel/actor.ts'
export { Appearance, DEFAULT_THEME_PRESET, THEME_PRESETS, ThemePresetId, SetAppearanceInput, Theme, MAX_PINNED_PAGES, PinnedPages, SetPinnedPagesInput, contrastFailures, resolveColours, resolveTheme, themeProperties, type ThemeColours } from '../modules/team/team/shared/index.ts'
export { ApiErrorBody, ErrorCode, Id, ImageValue, ListQuery, type Paginated, slugify, ValidationIssue } from '../kernel/common.ts'
export { ContentSource, ContentSources, withContentSources } from '../modules/content/entries/shared/content-sources.ts'
// Entries, trash, media and the content the site reads.
export { CreateEntryInput, EntryGroupsInput, EntryListQuery, type PublishedEntry, PublishedEntryListQuery, PublishEntryInput, SaveEntryInput } from '../modules/content/entries/shared/entries.ts'
export { RecordListQuery, type EntityDescriptor, type EntityListColumn, type EntityListFilter, type RecordPage, type RecordRow } from '../modules/content/entries/shared/records.ts'
export { TrashQuery } from '../modules/content/trash/shared/trash.ts'
export { CropMediaInput, MAX_PLAYABLE_UPLOAD_BYTES, MAX_UPLOAD_BYTES, MediaListQuery, PublishedMedia, SVG_CSP, UpdateMediaInput } from '../modules/media/media/shared/media.ts'
export { PublishedSiteData, PublishedSiteWords } from '../modules/delivery/content-delivery/shared/public.ts'
export { resolveImage, type SiteValues } from '../modules/delivery/content-delivery/shared/site-values.ts'
export { AiChangeQuery, RevertAiChangeQuery } from '../modules/delivery/content-delivery/shared/ai-changes.ts'
export { FrontendInput, UpdateFrontendInput } from '../modules/delivery/content-delivery/shared/frontends.ts'
export { type ContentPreview, ContentPreviewQuery, CreateEntryPreviewInput } from '../modules/delivery/content-delivery/shared/previews.ts'
export { PurgeTargetInput, type PurgeTargetList, ReportFrontendBuildInput, ROUTES_CACHE_TAG } from '../modules/delivery/content-delivery/shared/purge-targets.ts'
// Settings, features and maintenance.
export { DEFAULT_SETTINGS, SiteSettings, type SiteSettingsView, UpdateSiteSettingsInput } from '../modules/settings/settings/shared/settings.ts'
export { SetModuleInput } from '../modules/settings/settings/shared/module-switches.ts'
export { type MaintenanceInfo, SetMaintenanceInput } from '../modules/operations/status/shared/maintenance.ts'
export { type ThirdPartyLicence } from '../modules/settings/settings/shared/about.ts'
// Modules: packages, the admin host and the trust approval.
export {
  DASH_HOST_GLOBAL,
  dashFilesOf,
  dashPartsView,
  ApproveModuleInput,
  hasDashPlaces,
  inboxItemsOf,
  searchItemsOf,
  SEARCH_SOURCE_LIMIT,
  SEARCH_SOURCE_TIMEOUT_MS,
  InstallModuleInput,
  InstallModulePackageConsent,
  InstallModulePackagesInput,
  MAX_PACKAGES_AT_ONCE,
  MAX_PLUGIN_PACKAGE_BYTES,
  MAX_SANDBOX_PACKAGE_BYTES,
  MODULE_ROOT_ATTRIBUTE,
  type ModuleDash,
  type ModuleEntryColumnView,
  type ModuleEntrySlotProps,
  type ModuleEntrySlotView,
  type ModuleInboxItem,
  type ModuleInboxSourceView,
  type ModuleSearchItem,
  type ModuleSearchSourceView,
  type InstalledModuleInfo,
  type ModulePackageDash,
  ModulePackageFile,
  type ModulePackageFileRef,
  type ModuleFileContent,
  type ResolvedModulePackage,
  type ModulePackageLeftOut,
  type ModulePackageSite,
  type ModulePanelProps,
  modulePortalId,
  type ModuleWidgetSize,
  type ModuleWidgetView,
  ReauthenticateForApprovalInput,
  RemoveUntrustedModuleInput,
  SaveUntrustedModulePageInput,
  SetOptionalCapabilityInput,
  SetOutboundLimitInput,
  SetModuleEnabledInput,
  SHARED_MODULES,
  sidebarEntriesOf,
  sidebarGroupOf,
  SwitchKeptPackageInput,
  TurnOffModuleInput,
  UninstallModuleInput,
  type UntrustedModulePageLink,
  UntrustedModuleSettings,
  UpdateModuleSettingsInput
} from '../modules/packages/packages/shared/index.ts'
// The presets and the first run (batches RS6c and RS6d): the preset ids and the first run's input and views.
export { BARE_PRESET, PRESET_IDS, REVOCATIONS_PATH, type PresetId, type PresetManifest, type PresetInstallReport, type PresetPackage } from '../modules/packages/packages/shared/preset.ts'
export { FirstRunChoice, FIRST_RUN_LANGUAGES, type FirstRunPreset, type FirstRunOverview, type FirstRunResult } from '../modules/packages/packages/shared/first-run.ts'
export { RetryOutsideServiceInput } from '../modules/operations/health/shared/health.ts'
// Data, paths, email, mailing lists and contacts.
export { DataItem, type DataResult, type ItemField } from '../features/data/shared/sources.ts'
export { PublishedPageSummary } from '../modules/content/paths/shared/paths.ts'
export { BlockEmailAddressInput, EmailLogQuery, EmailSuppressionQuery, SendTestEmailInput, UpdateEmailSettingsInput } from '../modules/email/email/shared/email.ts'
export { ResetEmailTemplateInput, SendEmailTemplateTestInput, UpdateEmailTemplateInput } from '../modules/email/email/shared/templates.ts'
export { BulkSubscribersQuery } from '../modules/business/mailing-lists/shared/mailing-lists.ts'
// Accounts, organisations, links and webhooks.
export { AccountListQuery, AccountNewPasswordInput, AccountPasswordInput, AccountPasswordResetInput, AccountSessionView, AccountSettings, AccountSignInInput, AccountSignUpInput, ConfirmAccountAddressInput, UpdateAccountInput } from '../modules/accounts/accounts/shared/accounts.ts'
export { type AccountRoleGrant, GiveAccountRoleInput } from '../modules/accounts/accounts/shared/roles.ts'
export { ChangeMembershipInput, ChangeOrganisationRoleInput, CreateOrganisationInput, InviteToOrganisationInput, MyOrganisation, MyOrganisationView, OrganisationKept, OrganisationListQuery, OrganisationRoles, OrganisationViewQuery, RenameOrganisationInput, TeamCreateOrganisationInput } from '../modules/accounts/accounts/shared/organisations.ts'
export { LinkInput, LinkView, RedeemLinkInput } from '../modules/business/codes/shared/codes.ts'
export { UpdateWebhookEndpointInput, WebhookEndpointInput } from '../modules/webhooks/webhooks/shared/webhooks.ts'
// Channels, events, programs, retention, dashboard, consent and privacy.
export { ChannelInput, UpdateChannelInput } from '../modules/channels/channels/shared/channels.ts'
export { EventDeliveriesQuery } from '../kernel/events/shared/events.ts'
export { ApproveProgramInput, RegisterProgramInput } from '../modules/programs/programs/shared/programs.ts'
export { UpdateRetentionInput } from '../features/retention/shared/retention.ts'
export { type DashboardLayoutView, DashboardCard, DashboardScope, type EditedEntry, SaveDashboardLayoutInput } from '../modules/dash-shell/dashboard/shared/dashboard.ts'
export { ConsentReceiptInput, ConsentReceiptLookup } from '../features/consent/shared/consent.ts'
// The published consent category's shape is the public site data's (content delivery, RS9e).
export { PublishedConsentCategory } from '../modules/delivery/content-delivery/shared/index.ts'
export { PersonQuery } from '../features/privacy/shared/privacy.ts'
// Errors, backups, limits, tax and ids.
export { type DashPartKind, type BackgroundWorkStatus, ErrorListQuery, ModulePartErrorInput, ResolveErrorInput, SITE_ERROR_BODY_LIMIT, SiteErrorInput, UpdateAlertRulesInput } from '../modules/errors/errors/shared/errors.ts'
export { BackupManifest, UpdateBackupSettingsInput } from '../modules/backups/backups/shared/backups.ts'
export { type LimitName } from '../modules/operations/limits/shared/limits.ts'
export { VatNumberCheckInput, VatRateChange } from '../modules/business/tax/shared/settings.ts'
export { type AccountId, toAccountId } from '../kernel/identity/ids.ts'
// Fields, search, locations and releases.
export { fieldShown } from '../modules/content/fields/base.ts'
export { type FieldDescriptor, type FieldKind } from '../modules/content/fields/descriptor.ts'
export { LinkValue } from '../modules/content/fields/values.ts'
export { type SearchHighlight, type SearchHit, SearchQuery, type SearchResult } from '../modules/search/search/shared/search.ts'
export { LocationInput, UpdateLocationInput } from '../modules/business/locations/shared/locations.ts'
export { PreviewUpdateInput, ReleaseFile, type UpdatePreview } from '../modules/operations/upgrades/shared/release.ts'
