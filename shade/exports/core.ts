// Every feature's manifest part, so modules load with all their parts (decision 0003).
import './manifest-parts.ts'
// The alert rules of the team and accounts (review foundation 9): registered with the errors part, from here so their
// front doors don't import errors (settings leads back to the team).
import '../modules/team/team/server/alerts.ts'
// Work a member starts in a trusted module (decision 0010 point 11): its uninstall forgets the module's runs.
import '../modules/team/team/server/member-runs.ts'
import '../modules/accounts/accounts/server/alerts.ts'

/*
 * `@shadestack/core/services`: exactly the names something outside core imports through this entry point (step 4 of the
 * inventory refactor, batch C4): the API, the admin's server parts, the browser tests' servers and the scripts. Core's own
 * files and the module SDK reach what they need by path. A name nothing outside imports stays out; a new import from
 * outside core adds its line here. What only tests use is in `./testing.ts`, and the permissions are in
 * `@shadestack/core/permissions`.
 */
export {
  actingAs,
  asModule,
  bindPrincipal,
  closeStep,
  bindRequestAccount,
  bindRequestMember,
  forModule,
  inReadOnlyTransaction,
  openStep,
  systemContext,
  rootContext,
  type ServiceContext
} from '../kernel/context.ts'
// A module's own way to its rows (decision 0019 point 8.1): `moduleData(<module>)` for a generated entity's service.
export { moduleData } from '../kernel/data/module-data.ts'
// The structured logger and the request id of what is running (decision 0018 point 11).
export { configureCoreLocales } from '../kernel/messages.ts'
export { configureLog, log, loggerFor, logHereOnly } from '../kernel/log.ts'
export { DURATION_BUCKETS, metrics, MetricsRegistry } from '../kernel/metrics.ts'
export { SHADE_VERSION } from '../kernel/version.ts'
export {
  configureTrace,
  parseTraceParent,
  span,
  trace,
  type SpanOptions,
  type TraceDriver,
  type TraceLevel
} from '../kernel/trace.ts'
export { acceptRequestId, currentRequestId, newRequestId, runWithRequestId } from '../kernel/log-context.ts'
// The actor a module acts as when no editor started its work (decision 0011).
export { moduleActor } from '../kernel/actor.ts'
// The actor of core's own work that no person started (decision 0010 point 16); contexts come from `systemContext`.
export { systemActor } from '../kernel/actor.ts'
export {
  createTeamAuth,
  handleTeamAuth,
  PUBLIC_AUTH_PATHS,
  type TeamAuth,
  type TeamOidcOptions,
  type TeamOidcProvider,
  type TeamOidcProviderId
} from '../modules/team/team/server/auth-loader.ts'
export { limitPasswordHashing } from '../kernel/passwords.ts'
export { createRebuildTrigger, type RebuildTrigger } from '../modules/delivery/content-delivery/server/rebuild-trigger.ts'
export { followEveryAddress } from '../modules/content/paths/server/index.ts'
export { releaseRebuildLease } from '../kernel/rebuild-lease.ts'
export {
  conflict,
  forbidden,
  INVALID_INPUT,
  isShadeError,
  notFound,
  parseInput,
  rateLimited,
  refusedAction,
  refusedModule,
  refusedReason,
  serviceUnavailable,
  ShadeError,
  unauthorized,
  validation
} from '../kernel/errors.ts'
export { readCapped } from '../kernel/read-capped.ts'
// One way out for modules (decision 0011 point 13): `moduleFetch`'s rules, which the sandbox's `/egress` uses too.
export { isOwnNetwork } from '../kernel/internal-networks.ts'
export { guardedFetch, OutboundFailure, OutboundRefusal, targetOf, type OutboundVerdict } from '../kernel/outbound.ts'
export { networkRefusal } from '../kernel/modules/capabilities/index.ts'

export {
  abandonIdempotent,
  clientKey,
  finishIdempotent,
  hitRateLimit,
  RATE_LIMIT_UNAVAILABLE,
  startIdempotent
} from '../kernel/protection/protection.ts'
export { verifyWebhook, type WebhookScheme } from '../kernel/protection/webhooks.ts'
export { createPreviewTokens } from '../modules/content/preview/server/index.ts'
// The service ports the modules register with the kernel at start (RS10f: the kernel's context names no module).
export { registerServicePorts, registerServicePortsFor, resetServicePorts, filesPort, requiredFilesPort, rebuildPort, previewsPort, programHostPort, mailPort, type ServicePorts } from '../kernel/service-ports.ts'
export type { ErrorReporter, PreviewTokens, ReportedError, ThreadTaskResult, ThreadTasks } from '../kernel/ports.ts'
// The module platform's ports and the supervisor's thread types (decisions 0007, 0013), for the API's drivers. Its
// services (capabilities, process status, health) join this entry when built: every service exported
// here must refuse before it does anything (service-access.test.ts).
export type { ConnectionStatus } from '../kernel/ports.ts'
export {
  freeConnectionSlot,
  sharedConnectionLimiter,
  type WebSocketConnector,
  type WebSocketPeer
} from '../kernel/connections.ts'
export { withProcessConnections } from '../modules/packages/packages/server/connections.ts'
export type {
  Breakers,
  BreakerState,
  BreakerStatus,
  Cache,
  CoordinationPorts,
  Counters,
  Messages,
  QueuedJob,
  ShadeChannel,
  ShadeMessage,
  WorkQueue
} from '../kernel/ports.ts'
// The modules' cache (decision 0007 point 3): a content clear a container owes is made good by its follower.
export { clearEveryModuleCache, settleContentClears } from '../modules/cache/cache/server/index.ts'
export { useOutboundCounters } from '../kernel/outbound-limit.ts'
// Circuit breakers for outside services (decision 0018 point 13).
export {
  BREAKER_FIRST_OPEN_MS,
  BREAKER_JITTER,
  BREAKER_KEEP_MS,
  BREAKER_MAX_OPEN_MS,
  BREAKER_MIN_FAILURES,
  BREAKER_WINDOW_MS,
  forgetOpenBreakers,
  openBreakerIn,
  throughBreaker,
  useBreakers
} from '../kernel/breaker.ts'
// The rules the Redis driver shares with the memory ports (decision 0007 point 3): leases on a store, and the checks.
export { checkTtl, leasesOn, leaseValue, systemClock, type CoordinationClock, type LeaseStore } from '../kernel/coordination/leases.ts'
export { checkDedupeKey, DEDUPE_TTL_MS, readMessage } from '../kernel/coordination/memory.ts'
// Messages replacing polling (decision 0007 point 3): what each container follows, with the 60-second safety re-read.
export { follow, type Follower, type RereadCause } from '../kernel/coordination/follow.ts'
// The worker container role's scheduler (decision 0013 points 12 and 13): schedules on leases, one run per due time.
export { Scheduler, type ScheduledWork } from '../kernel/schedules/scheduler.ts'
export { parseCron, timeZoneProblem } from '../kernel/schedules/cron.ts'
// Modules' processes (decision 0013 point 12): the worker container role's supervisor, and their status for the
// Modules page with an admin's Restart.
export {
  ProcessSupervisor,
  withProcessDefaults,
  type ProcessCrash,
  type ProcessThread,
  type ProcessThreadSpec,
  type ThreadFactory,
  type WantedProcess
} from '../kernel/processes/supervisor.ts'
export type { ProcessParams } from '../kernel/modules/capabilities/index.ts'
export {
  listProcessStatus,
  PROCESS_STATUS_TOUCH_MS,
  processRestartRequests,
  recordProcessStatus,
  requestProcessRestart,
  touchProcessStatus
} from '../modules/packages/packages/server/process-status.ts'
export { listInstalledModuleHealth, installedModuleHealthSchedule } from '../modules/packages/packages/server/health.ts'
// The modules' health (the kernel's fault boundary) and the outside services (decision 0003 point 20.6, decision 0018 point 13.10).
export { recordScheduleRun } from '../kernel/modules/measures.ts'
export { moduleHealthSchedule } from '../kernel/modules/fault-boundary.ts'
export { listModuleHealth } from '../modules/operations/health/server/module-health.ts'
// The OAuth2 client (decision 0002 point 9.9, batch C2): the admin's connect, callback and disconnect.
export { disconnectOAuth, finishOAuth, listOAuthAccounts, startOAuth } from '../modules/packages/packages/server/oauth.ts'
export {
  rotateSecrets,
  secretsRotationStatus,
  RESEAL_BATCH_SIZE,
  sampleSealedValues,
  type RotateSecretsResult
} from '../modules/packages/packages/server/secrets-rotation.ts'
// The outside services SHADE stopped calling for a while (decision 0018 point 13.10).
export { listOutsideServices, retryOutsideService } from '../modules/operations/health/server/outside-services.ts'

export { aiChangesInbox, countAiChangesAwaiting, listAiChanges, revertAiChange } from '../modules/ai/ai/server/index.ts'
export { listAudit, listAuditActions } from '../modules/audit/audit/server/index.ts'
export { SYSTEM_ACTOR_ID } from '../kernel/actor.ts'
// The refusal recorder is the kernel's since RS4d (decision 0018 point 6): it emits `kernel.refusal.recorded` on the bus.
export { recordRefusal, type RefusalContext, type RefusalRecord } from '../kernel/events/index.ts'

export { publicCollectionSchemas } from '../modules/content/entries/server/published.ts'
// Everything except `uncheckedEntries`, which only the facades inside core may use.
export {
  createEntry,
  deleteEntry,
  getEntry,
  compareEntryVersions,
  getEntryReferrers,
  getEntryVersion,
  getPublicEntry,
  getSingleton,
  listEntries,
  listEntryVersions,
  listPublicEntries,
  patchEntry,
  publishEntry,
  restoreEntryVersion,
  saveEntry,
  unpublishEntry
} from '../modules/content/entries/server/collections.ts'
// The generated record service (RS5b): one per registered record entity, served on its generated routes.
export {
  createEntityRecord,
  deleteEntityRecord,
  descriptorEntityRecord,
  entityDescriptorOf,
  entityPathOf,
  entityServiceOf,
  getEntityRecord,
  listEntityRecords,
  patchEntityRecord,
  recordService,
  registeredEntities,
  registerEntityService,
  unregisterEntityServices
} from '../modules/content/entries/server/entities.ts'
export { entityRoutes, type EntityRoute } from '../modules/content/entries/server/entity-routes.ts'
// Who else has an entry open (decision 0014 point 11): the admin's editors, on team members' screens.
export {
  entryPresence,
  entrySavedBy,
  heartbeatEntry,
  leaveEntry,
  presenceChannel,
  type PresentMember
} from '../modules/content/presence/server/index.ts'
// The trash (decision 0008 point 14): deleting above moves an entry there; the Trash screen lists entries and media.
export { purgeEntry, restoreEntry } from '../modules/content/entries/server/trash.ts'
export { emptyTrash, listTrash } from '../modules/content/trash/server/index.ts'
// Entry groups (decision 0010 point 19): admins change an entry's groups in the entry editor.
export { getEntryGroups, setEntryGroups } from '../modules/content/entries/server/entry-groups.ts'
export {
  createFrontend,
  deleteFrontend,
  frontendOrigins,
  listFrontends,
  reportFrontendBuild,
  updateFrontend
} from '../modules/delivery/content-delivery/server/frontends.ts'
export {
  createEntryPreview,
  listPreviewShares,
  previewFrontends,
  readContentPreview,
  revokePreviewShare
} from '../modules/delivery/content-delivery/server/previews.ts'
export {
  clearCachesNow,
  createPurgeTarget,
  deletePurgeTarget,
  listPurgeTargets,
  testPurgeTarget
} from '../modules/delivery/content-delivery/server/purge-targets.ts'
export {
  cropMedia,
  getMedia,
  getMediaUsage,
  listMedia,
  listUnusedMedia,
  replaceMedia,
  updateMedia,
  uploadMedia
} from '../modules/media/media/server/media.ts'
export { deleteMedia, purgeMedia, restoreMedia } from '../modules/media/media/server/trash.ts'
export { getPublicMedia, getPublicSite, readModuleModel } from '../modules/delivery/content-delivery/server/public.ts'
export {
  matchModuleRead,
  moduleReadPath,
  moduleReadRoutes,
  READ_CONTENT_TYPES
} from '../modules/delivery/content-delivery/server/read-api.ts'

export {
  getAppearance,
  getLanguages,
  getPublicSettings,
  getSettings,
  readSiteSettings,
  setOwnAppearance,
  setTeamAppearance,
  updateSettings,
  withSettingsRead
} from '../modules/settings/settings/server/settings.ts'
export { getPinnedPages, setPinnedPages } from '../modules/team/team/server/pinned-pages.ts'
export { listModules, resumeModule, setModule } from '../modules/settings/settings/server/module-switches.ts'
export { refreshModuleSwitch } from '../kernel/modules/module-switches.ts'
export {
  getMaintenance,
  refreshMaintenance,
  setMaintenanceMode,
  switchMaintenanceAsSystem
} from '../modules/operations/status/server/maintenance.ts'
export { aboutShade, type AboutFiles } from '../modules/settings/settings/server/about.ts'
export {
  allowPasskeyAddition,
  assertPasskeyAdditionAllowed,
  changePassword,
  confirmTwoFactor,
  createApiToken,
  createTeamMember,
  deleteTeamMember,
  describeTeamOidc,
  disableTwoFactor,
  getCurrentTeamMember,
  listApiTokens,
  listAutomationActions,
  listTeamMembers,
  oidcSignInFailed,
  resetTwoFactor,
  resolveApiTokenUse,
  resolveSession,
  revokeApiToken,
  setOwnLocale,
  signIn,
  signOut,
  startOidcSignIn,
  startTwoFactor,
  teamSessionId,
  updateOwnProfile,
  updateTeamMember,
  verifyTwoFactor
} from '../modules/team/team/server/team.ts'
// The owner's account on a fresh instance's first visit (decision 0009 point 2).
export { createOwner, issueOwnerSetupCode, OWNER_CODE_MS, ownerSetupOpen } from '../modules/team/team/server/owner-setup.ts'
export { createTokenRequestLog, listTokenRequests, type TokenRequestLog } from '../modules/team/team/server/token-requests.ts'
export {
  createCustomRole,
  deleteCustomRole,
  explainPermission,
  listAssignableActions,
  listBuiltInRoles,
  listCustomRoles,
  listGivableRoles,
  loadCustomRoles,
  syncModuleRoles,
  updateCustomRole
} from '../modules/team/team/server/roles.ts'
export { createTeamGroup, deleteTeamGroup, listTeamGroups, updateTeamGroup } from '../modules/team/team/server/groups.ts'
export { teamMemberByEmail, teamMemberNames } from '../modules/team/team/server/directory.ts'
export {
  confirmEmailChange,
  requestEmailChange,
  requestPasswordReset,
  resetPasswordWithLink,
  sendInvitation
} from '../modules/team/team/server/password-links.ts'
// The one way a copy of the instance's data leaves it (decision 0007 point 10), and its producers (`backupDataProducer`).
export {
  confirmTakeData,
  dataProducerOf,
  startTakeData,
  takeDataFactors,
  takeDataPasskeyOptions,
  takeDataResult,
  type DataProducer
} from '../modules/team/team/server/take-data.ts'
export { auditDataProducer } from '../modules/team/team/server/audit-export.ts'
export { createLocalFiles, createS3Files, createS3Objects, type FilesDriver } from '../modules/media/media/server/files/index.ts'
export { listOutboundCalls, outboundLimitOf, setOutboundLimit } from '../modules/packages/packages/server/outbound-limits.ts'
export {
  getSwitches,
  listInstalledModules,
  readModuleSettings,
  refreshInstalledModuleSwitch,
  updateModuleSettings
} from '../modules/packages/packages/server/modules.ts'
export { createVault, openSealed, type Vault } from '../kernel/vault.ts'
export {
  deleteModuleBackup,
  exportModuleData,
  getModuleBackup,
  getModuleImpact,
  listModuleBackups,
  setModuleEnabled,
  turnOffModule,
  uninstallModule
} from '../modules/packages/packages/server/turn-off.ts'
export {
  allowedHostsOf,
  checkSandboxPackage,
  exportUntrustedModuleData,
  getUntrustedModuleSettings,
  installSandboxPackage,
  listUntrustedModuleRows,
  removeUntrustedModule,
  sandboxCall,
  stopUntrustedModule,
  untrustedModuleOf,
  untrustedModulesVersion,
  untrustedSwitchState,
  updateUntrustedModuleSettings,
  type BridgeContext,
  type SandboxCaller,
  type SandboxRouteRequest
} from '../modules/packages/packages/server/untrusted.ts'
export {
  generateModuleKeys,
  parseTrustedKeys,
  signModuleFile,
  type TrustedModuleKey
} from '../modules/packages/packages/server/signatures.ts'
// The release keys of the image (`release-keys.json`, read at start, never from the environment; decision 0019 point 6.1).
export { loadReleaseKeys, type ReleaseKey } from '../kernel/modules/release-keys.ts'
// The signed catalogue index and revocation list (decision 0019 points 5, 6.4 and 6.5, batch RS6b): formats, checks and the image's list.
export {
  applyRevocationList,
  checkIndexedPackage,
  emptyRevocationState,
  indexEntryOf,
  isKeyRevoked,
  isPackageRevoked,
  loadImageRevocations,
  parseImageRevocationsFile,
  revocationsOf,
  revocationStateOf,
  verifyCatalogueIndex,
  verifyRevocationList,
  INDEX_FILE,
  REVOCATIONS_FILE,
  SIGNED_KINDS,
  type CatalogueIndex,
  type CatalogueIndexEntry,
  type RevocationList,
  type RevocationState,
  type RevokedKey
} from '../kernel/modules/catalogue-index.ts'
// The stored revocations (`module_revocations`, adds only) and their application at start (batch RS6b).
export {
  applyFetchedRevocationList,
  applyRevocationListToDb,
  currentRevocations,
  revocationsAtStart,
  storedRevocationState
} from '../modules/packages/packages/server/revocations.ts'
export {
  describeUnlisted,
  hasUnlistedCapabilities,
  inspectModulePackage,
  inspectModulePackages,
  installModulePackage,
  installModulePackages,
  latestRestartRequest,
  modulePackageFile,
  modulePackagesDash,
  modulePackagesForStart,
  modulePackagesSite,
  packPackage,
  unpackPackage,
  removeModulePackage,
  requestRestart,
  unlistedDashPlaces,
  unlistedCapabilities,
  type LoadedModulePackage
} from '../modules/packages/packages/server/packages.ts'
export {
  keptPackageSwitch,
  listModulePackages,
  stagedToSwitchIn,
  switchInStagedPackages,
  switchToKeptPackage,
  type PackageTrustSettings
} from '../modules/packages/packages/server/package-versions.ts'
export {
  getUntrustedModulePage,
  listUntrustedModulePages,
  saveUntrustedModulePage
} from '../modules/packages/packages/server/module-pages.ts'
export { adminFrameOrigins, moduleHasDashPart } from '../modules/packages/packages/server/dash-parts.ts'
export { cataloguePackageFile, finishModuleSetup, moduleSetupCatalogue, moduleSetupOpen, readModuleCatalogue, type CatalogueConfig } from '../modules/packages/packages/server/catalogue.ts'
// The first run on the owner link and `SHADE_PRESET` (decision 0019 point 5.5, batch RS6d).
export { applyConfiguredPreset, chooseFirstRun, firstRunOverview, type FirstRunConfig } from '../modules/packages/packages/server/first-run.ts'
// The presets, the catalogue's fetch and the install pipeline (decision 0019 points 5.5 and 15.7, batch RS6c).
export { installPreset, InstallPresetInput, type PresetConfig } from '../modules/packages/packages/server/preset.ts'
// RS6f: a preset's sample content, imported from the catalogue's signed file and removed in one action.
export { importSampleContent, ImportSampleInput, type SampleImportReport } from '../modules/packages/packages/server/sample.ts'
export { removeSampleContent, sampleContentState, type SampleContentState, type SampleRemoval } from '../features/instance-export/server/sample.ts'
export { cataloguePolicy, catalogueSourceOf, defaultCatalogueSource, DEFAULT_CATALOGUE_ADDRESS, fetchCatalogueIndex, fetchCataloguePackage, fetchPresetList, fetchRevocationList, type CatalogueSource } from '../modules/packages/packages/server/catalogue-fetch.ts'
// Offline (batch RS6e): the mirror's daily revocation fetch, and `shade module install <file>` through the upload's path.
export { revocationFetchSchedule, REVOCATION_FETCH_INTERVAL_MS, type RevocationFetchConfig } from '../modules/packages/packages/server/revocation-fetch.ts'
export { installModulePackageFromFile } from '../modules/packages/packages/server/console-install.ts'
export { checkPresetList, verifyPresetList, type PresetList, type PresetListModule, type PresetManifestLike, type PresetPlan } from '../kernel/modules/preset-list.ts'
export { instanceTrust } from '../modules/packages/packages/server/trust-info.ts'
// The approval flow (decision 0011 point 6): only while the operator switched it on (SHADE_PACKAGE_APPROVAL).
export {
  approvalPasskeyOptions,
  approvalReview,
  approveModulePackage,
  discardPendingApproval,
  listPendingApprovals,
  reauthenticateForApproval,
  revokeModuleApproval,
  submitForApproval,
  teamIdentity
} from '../modules/packages/packages/server/approvals.ts'

// Each module's capabilities on this instance (decision 0011): their states, the optional switch, and the refusals.
export {
  capabilityActive,
  capabilityStates,
  declaredCapabilities,
  setOptionalCapability
} from '../modules/packages/packages/server/capabilities.ts'
// Usage limits per instance (decision 0004 point 15): the operator's limits, the Usage card and the counts.
export { countRequest, getUsage, setLimits, usageForMetrics } from '../modules/operations/limits/server/index.ts'
// The System status page (decision 0018 point 11.8): one collector over queues, the worker, sizes, backups and emails.
export { getSystemStatus } from '../modules/operations/status/server/index.ts'
// Scheduled, encrypted backups (decision 0007 point 9): the schedules the worker adds where there is a target, and the status.
export { backupDataProducer, listDownloadableBackups } from '../modules/backups/backups/server/index.ts'
// Exporting an instance (decision 0007 point 11): one readable .tar, after signing in again.
export {
  importContent,
  instanceDataProducer,
  startContentExport,
  type ContentExportParts,
  type ContentImportResult,
  type ContentImportSource,
  type InstanceExport
} from '../features/instance-export/server/index.ts'
// Updates (decision 0004 point 6): the release file, the preview of an update, the update history and the update notice (decision 0001 point 10).
export { buildReleaseFile, listUpgradeHistory, planUpdate, previewUpdate, readReleaseFile, updateNotice } from '../modules/operations/upgrades/server/index.ts'
export {
  backupSchedules,
  checkBackup,
  confirmKeptSecretsCopy,
  readKeptSecretsCopy,
  requestBackupNow,
  emptyDatabase,
  erasuresSince,
  getBackupOverview,
  getBackupStatus,
  isDatabaseEmpty,
  listBackups,
  missingMediaKeys,
  parseBackupKey,
  readMediaKeys,
  restoreBackup,
  recordBackupTargetChange,
  runBackup,
  updateBackupSettings,
  verifyRestored,
  type BackupEnvironment,
  type BackupOptions,
  type BackupTarget,
  type BackupTargetChange,
  type RehearsalOptions,
  type RestoredChecks,
  type RestoreSource
} from '../modules/backups/backups/server/index.ts'
export { dataSourceShape, resolveDataSource } from '../features/data/server/sources.ts'
export {
  getEmailSettings,
  listEmailLog,
  renewEmailWebhook,
  sendTestEmail,
  updateEmailSettings
} from '../modules/email/email/server/email.ts'
export { handleEmailWebhook } from '../modules/email/email/server/events.ts'
export {
  listEmailTemplates,
  resetEmailTemplate,
  sendEmailTemplateTest,
  updateEmailTemplate
} from '../modules/email/email/server/templates.ts'
export { blockEmailAddress, listEmailSuppressions, unblockEmailAddress } from '../modules/email/email/server/suppressions.ts'
export { listBulkLists, listBulkSubscribers } from '../modules/business/mailing-lists/server/lists.ts'

export {
  deleteAccount,
  getAccountSettings,
  isAccountsOn,
  listAccounts,
  resendAccountConfirmation,
  sendAccountMail,
  sendAccountPasswordLink,
  signOutAccount,
  updateAccount,
  updateAccountSettings
} from '../modules/accounts/accounts/server/accounts.ts'
export {
  confirmAccountAddress,
  createAccountAuth,
  deleteOwnAccount,
  readAccountSession,
  requestAccountPasswordReset,
  resetAccountPassword,
  resolveAccountSession,
  sendAccountConfirmation,
  signInAccount,
  signOutAccountSession,
  signUpAccount,
  type AccountAuth
} from '../modules/accounts/accounts/server/auth-loader.ts'
export { changeMembership, createMyOrganisation, createOrganisation, deleteOrganisation, getOrganisation, inviteToOrganisation, listOrganisations, myOrganisation, myOrganisations, organisationKept, organisationsOfAccount, removeMember, renameOrganisation, withdrawInvite, type OrganisationActor } from '../modules/accounts/accounts/server/organisations.ts'
export {
  changeOrganisationRole,
  organisationRoles,
  giveAccountRole,
  listAccountRoleOptions,
  listAccountRoleGrants,
  takeAccountRole,
  accountRolesFor
} from '../modules/accounts/accounts/server/roles.ts'
export { invalidView, linkPage, linkTheme, useLink, viewLink } from '../modules/business/codes/server/index.ts'
// Locations (decision 0002 point 21.3): the Locations screen's services.
export { createLocation, deleteLocation, listLocations, updateLocation } from '../modules/business/locations/server/locations.ts'
// Tax (decision 0002 point 21.6): the VAT rates screen's services, the VIES switch and the One-Stop-Shop report.
export { listVatRates, setVatRate } from '../modules/business/tax/server/rates.ts'
export { setVatNumberCheck } from '../modules/business/tax/server/vies.ts'
export { ossCsv, ossReport } from '../modules/business/tax/server/oss.ts'
// The search index and the content API's search (decision 0008 point 12).
export { rebuildSearchIndex, searchEntries, searchPublished, searchRebuildStatus } from '../modules/search/search/server/index.ts'

// Core's queues (decision 0013 point 15): the worker's relay and consumer run them.
// Background data migrations (decision 0004 point 6.1): the worker queues them at start; Settings shows and steers them.
export { dataMigrationRecords, queueDataMigrations } from '../kernel/upgrades/data-migration-runner.ts'
export { applyRowSecurity, assertRowSecurity, registeredCoreTables, rowSecurityProblems } from '../kernel/upgrades/row-security.ts'
export { narrowViewProblems } from '../kernel/upgrades/narrow-views.ts'
export { guardedTableNames } from '../kernel/modules/loader.ts'
export { listDataMigrations, pauseDataMigration, resumeDataMigration, retryDataMigration } from '../modules/operations/data-migrations/server/index.ts'
export { consumedQueues, featureOfQueue, OUTBOX_RELAY_EVERY_MS, queueBacklog, queueNames, relayOutbox, settleJob } from '../kernel/queue/queue.ts'
export { moduleOfJobQueue } from '../kernel/queue/module-jobs.ts'
export { cancelQueuedJob, type QueueReport, readQueueReport } from '../modules/operations/queue/server/index.ts'
// The event bus's failed deliveries, which admins send again (decision 0014 point 4).
export { listFailedEventDeliveries, resendFailedEventDelivery } from '../modules/errors/errors/server/index.ts'
// Channels (decision 0013): the Channels screen's services, and a module's messages to the team's chats.
export {
  createChannel,
  deleteChannel,
  listChannelDeliveries,
  listChannelKinds,
  listChannels,
  resendChannelDelivery,
  sendTestMessage,
  updateChannel
} from '../modules/channels/channels/server/index.ts'
// Outgoing signed webhooks (decision 0013 point 16): the Webhooks screen's services, and a module's events.
export {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  listWebhookEvents,
  resendWebhookDelivery,
  updateWebhookEndpoint
} from '../modules/webhooks/webhooks/server/index.ts'
// The client's programs (decision 0006 point 2): the Programs screen's programs, and their tokens.
export {
  approveProgram,
  listPrograms,
  registerProgram,
  revokeProgram,
  programApprovalFactors,
  programHostState,
  programLogs,
  programMetrics,
  programPasskeyOptions,
  startProgram,
  stopProgram
} from '../modules/programs/programs/server/index.ts'
// The host of the client's programs (decision 0006 point 2): the port the API's adapter implements (apps/api/src/orchestrators/host.ts).
export {
  ProgramHostError,
  type HostedProgram,
  type PersonalDataSubject,
  type ProgramHost,
  type ProgramHostCall,
  type ProgramHostErrorCode,
  type ProgramMetricSample
} from '../kernel/ports.ts'
// Realtime updates (decision 0014 point 11): a module says a route's answer changed; the API streams it to the pages.
export {
  matchSocket,
  realtimeChannel,
  socketChannel,
  socketEnvelope,
  SOCKET_CLOSE,
  SOCKET_LIMITS,
  type ModuleSocket,
  type SocketConnection,
  type SocketRequest
} from '../modules/realtime/realtime/server/index.ts'
export { QueueConsumer } from '../kernel/queue/consumer.ts'
export { getRetention, previewPurge, purgeExpired, updateRetention } from '../features/retention/server/retention.ts'
export { getDashboardLayout, resetDashboardLayout, saveDashboardLayout } from '../modules/dash-shell/dashboard/server/dashboard.ts'
export { editedLately } from '../modules/dash-shell/dashboard/server/edited-lately.ts'

export {
  eraseConsentReceipts,
  findConsentReceipts,
  listConsentConfigurations,
  storeConsentReceipt
} from '../features/consent/server/proof.ts'
export { erasePersonalData, exportOwnPersonalData, findPersonalData } from '../features/privacy/server/privacy.ts'
export {
  countErrorGroupsOpenedSince,
  listErrors,
  recordError,
  recordPermissionRefusal,
  reportModulePartError,
  reportSiteError,
  setErrorResolved,
  type ErrorReport
} from '../modules/errors/errors/server/errors.ts'
export { burst, getAlertRules, listAlerts, registerAlertRule, updateAlertRules } from '../modules/errors/errors/server/alerts.ts'
export {
  backgroundWorkStatus,
  lastWorkerHeartbeat,
  reportMissingWorker,
  WORKER_MISSING_AFTER_MS,
  WORKER_HEARTBEAT_EVERY_MS,
  workerHeartbeatFresh,
  writeWorkerHeartbeat
} from '../modules/errors/errors/server/background.ts'
// Core's own schedules, registered by each feature (review kernel 3), for the worker.
export { coreSchedules } from '../kernel/schedules/registry.ts'
