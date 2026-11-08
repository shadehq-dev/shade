// Every feature's manifest part, so plugins load with all their parts (decision 0004).
import './manifest-parts'
// The alert rules of the team and users (review foundation 9): registered with the errors part, from here so their
// front doors don't import errors (settings leads back to the team).
import '../features/team/server/alerts'
import '../features/users/server/alerts'

export * from '../kernel/context'
// The actor a plugin acts as when no editor started its work (decision 0008).
export { pluginActor, pluginReader } from '../kernel/actor'
// The actor of core's own work that no person started (decision 0027); contexts come from `systemContext`.
export { systemActor } from '../kernel/actor'
export * from '../features/team/server/auth-loader'
// Not `setPasswordHashCostForTests`: that one is for SHADE's own test setup only.
export {
  DEFAULT_PASSWORD_HASH_CONCURRENCY,
  generateToken,
  hashPassword,
  hashToken,
  limitPasswordHashing,
  PASSWORD_HASH_LINE,
  passwordHashing,
  verifyPassword,
  type PasswordHashLine,
  type PasswordHashOptions
} from '../features/team/server/crypto'
export * from '../features/publishing/server/rebuild-trigger'
export * from '../kernel/errors'
export * from '../kernel/hooks'
export * from '../kernel/read-capped'
// One way out for plugins (decision 0008 point 3): `pluginFetch`'s rules, which the sandbox's `/egress` uses too.
export { guardedFetch, OutboundFailure, OutboundRefusal, targetOf, type OutboundPolicy, type OutboundSeams, type OutboundVerdict } from '../kernel/outbound'
export { networkRefusal, type NetworkRefusalReason } from '../kernel/plugins/capabilities'
export { isDeclaredHost, pluginFetch, stubPluginNetwork, type PluginFetchInit } from '../features/plugin-manager/server/network'
export * from '../features/media/server/images'
export * from '../kernel/permissions'
export * from '../kernel/protection/protection'
export * from '../features/preview/server'
// Trusted plugins' thread tasks (decision 0010 point 26): run through the context's port, made by the API.
export { runThreadTask, THREAD_TASK_MAX_MEMORY_MB, THREAD_TASK_MAX_TIMEOUT_MS, THREAD_TASK_MEMORY_MB, THREAD_TASK_MIN_MEMORY_MB } from '../kernel/plugins/thread-tasks'
export type { PreviewTokenClaims, PreviewTokens, ThreadTaskResult, ThreadTaskRun, ThreadTasks } from '../kernel/ports'
// The plugin platform's ports and the supervisor's thread types (decisions 0003, 0010), for the API's drivers. Its
// services (capabilities, process status, health) join this entry when built: every service exported
// here must refuse before it does anything (service-access.test.ts).
export type { Cache, CoordinationPorts, Counters, Lease, Leases, Messages, QueuedJob, ShadeChannel, ShadeMessage, WorkQueue } from '../kernel/ports'
// The rules the Redis driver shares with the memory ports (decision 0003 point 3): leases on a store, and the checks.
export { checkTtl, leasesOn, leaseValue, systemClock, type CoordinationClock, type LeaseStore } from '../kernel/coordination/leases'
export { checkDedupeKey, DEDUPE_TTL_MS, manualClock, memoryCoordination, readMessage, type ManualClock, type MemoryCoordination } from '../kernel/coordination/memory'
// Messages replacing polling (decision 0003 point 3): what each container follows, with the 60-second safety re-read.
export { follow, SAFETY_REREAD_MS, type Follower, type FollowOptions, type RereadCause } from '../kernel/coordination/follow'
// The worker container role's scheduler (decision 0010 points 16 and 17): schedules on leases, one run per due time.
export { CRON_RECHECK_MS, dueMarkTtl, dueTime, Scheduler, SCHEDULE_LEASE_TTL_MS, SCHEDULER_STOP_WAIT_MS, type ScheduledWork, type SchedulerOptions } from '../kernel/schedules/scheduler'
export { nextRun, parseCron, timeZoneProblem, type CronSchedule } from '../kernel/schedules/cron'
// Plugins' processes (decision 0010 point 16): the worker container role's supervisor, and their status for the
// Plugins page with an admin's Restart.
export {
  noMemoryLeft,
  PROCESS_DEFAULTS,
  PROCESS_HEARTBEAT_MS,
  PROCESS_LEASE_TTL_MS,
  processLeaseName,
  ProcessSupervisor,
  withProcessDefaults,
  type PluginProcess,
  type ProcessCrash,
  type ProcessStatus,
  type ProcessStatusChange,
  type ProcessThread,
  type ProcessThreadSpec,
  type SupervisorOptions,
  type ThreadFactory,
  type WantedProcess
} from '../kernel/processes/supervisor'
export type { ProcessParams } from '../kernel/plugins/capabilities'
export {
  listProcessStatus,
  PROCESS_STATUS_PURGE_SCHEDULE,
  PROCESS_STATUS_TOUCH_MS,
  processHealthOf,
  processRestartRequests,
  purgeProcessStatus,
  recordProcessStatus,
  requestProcessRestart,
  touchProcessStatus,
  type ProcessStatusView
} from '../features/plugin-manager/server/process-status'
export {
  HEALTH_CHECK_INTERVAL_MS,
  HEALTH_CHECK_TIMEOUT_MS,
  listPluginHealth,
  pluginHealth,
  pluginHealthSchedule,
  PLUGIN_ERRORS_UNHEALTHY,
  PLUGIN_UNHEALTHY_ALERT_MS,
  recordScheduleRun,
  runHealthChecks,
  type HealthCheckHost
} from '../features/plugin-manager/server/health'
export type { HealthProblem, PluginHealth } from '../features/plugin-manager/shared/health'
export * from '../features/ai/server/ai-changes'
export * from '../features/audit/server/audit'
export { contentModel, registerContentModel } from '../features/entries/server/content-model'
// Everything except `uncheckedEntries`, which only the facades inside core may use.
export {
  createEntry,
  deleteEntry,
  getEntry,
  compareEntryVersions,
  getEntryVersion,
  getPublicEntry,
  getSingleton,
  listEntries,
  listEntryVersions,
  listPublicEntries,
  publishEntry,
  restoreEntryVersion,
  saveEntry,
  unpublishEntry,
  type EntryListOptions,
  type PublishedEntryListOptions
} from '../features/entries/server/collections'
export * from '../features/publishing/server/schedules'
export * from '../features/publishing/server/reviews'
export * from '../features/publishing/server/releases'
export * from '../features/publishing/server/frontends'
export * from '../features/media/server/media'
// The media references in a tree (a json field's scanner), for the apps.
export { findMediaReferences } from '../fields/references'
export * from '../features/publishing/server/public'
export * from '../features/publishing/server/read-api'
export * from '../features/publishing/server/rebuild'
export * from '../features/paths/server'
export * from '../features/settings/server/settings'
export { aboutShade, type AboutFiles } from '../features/settings/server/about'
export * from '../features/team/server/team'
export * from '../features/team/server/roles'
export * from '../features/team/server/password-links'
export * from '../features/media/server/files'
export * from '../features/plugin-manager/server/plugins'
export * from '../kernel/vault'
export * from '../features/plugin-manager/server/turn-off'
export * from '../features/plugin-manager/server/untrusted'
export * from '../features/plugin-manager/server/signatures'
export * from '../features/plugin-manager/server/packages'
export * from '../features/plugin-manager/server/plugin-pages'
export * from '../features/plugin-manager/server/admin-parts'
export { instanceTrust, pluginTrustView, type InstanceTrustConfig } from '../features/plugin-manager/server/trust-info'
// The approval flow (decision 0007 point 6): only while the operator switched it on (SHADE_PLUGIN_APPROVAL).
export { approvalPasskeyOptions, approvalReview, approvePluginPackage, discardPendingApproval, listPendingApprovals, reauthenticateForApproval, revokePluginApproval, submitForApproval, teamIdentity, APPROVAL_ATTEMPTS, APPROVAL_TICKET_TTL_MS, NEEDS_SECOND_FACTOR, type ApprovalIdentity, type ApprovalReview, type ApprovalSetting } from '../features/plugin-manager/server/approvals'
export { approvalChecks, RISKY_NODE_MODULES, unscopedRules } from '../features/plugin-manager/server/approval-checks'
export { SHIPPED_ADVISORIES } from '../features/plugin-manager/server/advisories'
// Each plugin's capabilities on this instance (decision 0008): their states, the optional switch, and the refusals.
export { capabilityActive, capabilityStates, declaredCapabilities, hasCapability, needCapability, setOptionalCapability } from '../features/plugin-manager/server/capabilities'
// Every plugin's kv (decision 0010 point 18), and its purge on the worker container role.
export { KV_PURGE_SCHEDULE, pluginKv } from '../features/kv/server'
// Every trusted plugin's private files (decision 0010 point 21), and their purge on the worker container role.
export { pluginFiles } from '../features/files/server'
// Notifications (decision 0010 point 25): at once or at a set time; the worker sends what is due.
export { cancelNotification, notify, notifyQueue, sendDueNotifications } from '../features/notify/server'
export * from '../features/data/server/sources'
export * from '../features/email/server/email'
export * from '../features/payments/server/payments'
export * from '../features/calendars/server/calendars'
export * from '../features/users/server/users'
export * from '../features/users/server/auth-loader'
export { assignUserRoleAs, giveUserRole, listUserRoleOptions, listUserMemberships, takeUserRole, userRolesFor } from '../features/users/server/roles'
export * from '../features/forms/server/forms'
export { connectFormPlugin, disconnectFormPlugin, listFormPlugins, resendFormSubmission } from '../features/forms/server/deliveries'
// Core's queues (decision 0010 point 19): the worker's relay and consumer run them.
export { consumedQueues, OUTBOX_RELAY_EVERY_MS, pluginOfJobQueue, relayOutbox, settleJob } from '../features/queue/server'
// Outgoing signed webhooks (decision 0010 point 20): the Webhooks screen's services, and a plugin's events.
export { createWebhookEndpoint, deleteWebhookEndpoint, failedWebhooksOf, listWebhookDeliveries, listWebhookEndpoints, listWebhookEvents, resendWebhookDelivery, sendWebhookEvent, setWebhookSeams, updateWebhookEndpoint } from '../features/webhooks/server'
// The client's services (decision 0024): the Services screen's services, and their tokens.
export { approveService, callService, listServices, registerService, revokeService, serviceApprovalFactors, serviceHostState, serviceLogs, serviceMetrics, servicePasskeyOptions, startService, stopService, NEEDS_SECOND_FACTOR_FOR_SERVICE, SERVICE_APPROVAL_ATTEMPTS, type ServiceIdentity } from '../features/services/server'
// The host of the client's services (decision 0024): the port the API's adapter implements (apps/api/src/orchestrators/host.ts).
export { ServiceHostError, type HostedService, type HostedServiceStatus, type PersonalDataSubject, type ServiceHost, type ServiceHostAnswer, type ServiceHostCall, type ServiceHostErrorCode, type ServiceMetricSample } from '../kernel/ports'
// Live updates (decision 0010 point 24): a plugin says a route's answer changed; the API streams it to the pages.
export { liveChannel, sendLiveUpdate } from '../features/live/server'
export { QUEUE_POLL_MS, QUEUE_VISIBILITY_MS, QueueConsumer, retryDelay, type ConsumedQueue, type QueueConsumerOptions } from '../kernel/queue/consumer'
export * from '../features/retention/server/retention'
export * from '../features/consent/server/consent'
export * from '../features/privacy/server/privacy'
export * from '../features/errors/server/errors'
export * from '../features/errors/server/alerts'
export * from '../features/errors/server/background'
export type { PaymentProvider } from '../features/payments/server/providers/types'
export { createMollieProvider } from '../features/payments/server/providers/mollie'
// Core's own schedules, registered by each feature (review kernel 3), for the worker.
export { coreSchedules, registerCoreSchedule, type CoreScheduleEnvironment } from '../kernel/schedules/registry'
