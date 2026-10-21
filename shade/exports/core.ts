// Every feature's plugin slot, so plugins load with all their parts (decision 0004).
import './plugin-slots'

export * from '../platform/context'
// The actor a plugin acts as when no editor started its work (decision 0008).
export { pluginActor, pluginReader } from '../platform/actor'
export * from '../features/users/server/auth'
export * from '../features/users/server/crypto'
export * from '../features/publishing/server/deploy'
export * from '../platform/errors'
export * from '../platform/hooks'
export * from '../platform/read-capped'
export * from '../features/media/server/images'
export * from '../platform/permissions'
export * from '../platform/protection/protection'
export * from '../features/publishing/server/preview'
export * from '../features/publishing/server/accessibility'
export type { PreviewTokenClaims, PreviewTokens, WorkerCheckResult, WorkerChecks } from '../platform/ports'
export * from '../features/ai/server/ai-changes'
export * from '../features/audit/server/audit'
export * from '../blocks/service'
export { contentModel, registerContentModel } from '../features/entries/server/content-model'
// Everything except `uncheckedEntries`, which only the facades inside core may use.
export {
  createEntry,
  deleteEntry,
  getEntry,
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
  type PublicEntryListOptions
} from '../features/entries/server/collections'
export * from '../features/publishing/server/schedules'
export * from '../features/publishing/server/reviews'
export * from '../features/publishing/server/releases'
export * from '../features/publishing/server/frontends'
export * from '../features/media/server/media'
// The media references in a block tree (the blocks field's scanner), for the apps.
export { findMediaReferences } from '../fields/blocks/server'
export * from '../features/publishing/server/public'
export * from '../features/publishing/server/read-api'
export * from '../features/publishing/server/rebuild'
export * from '../features/paths/server'
export * from '../features/settings/server/settings'
export * from '../features/users/server/users'
export * from '../features/users/server/roles'
export * from '../features/users/server/password-links'
export * from '../features/media/server/storage'
export * from '../features/plugin-manager/server/plugins'
export * from '../platform/vault'
export * from '../features/plugin-manager/server/turn-off'
export * from '../features/plugin-manager/server/uploads'
export * from '../features/plugin-manager/server/signatures'
export * from '../features/plugin-manager/server/packages'
export * from '../features/plugin-manager/server/plugin-blocks'
export * from '../features/plugin-manager/server/plugin-pages'
export * from '../features/plugin-manager/server/admin-parts'
export * from '../features/data/server/sources'
export * from '../features/email/server/email'
export * from '../features/payments/server/payments'
export * from '../features/scheduling/server/scheduling'
export * from '../features/visitors/server/visitors'
export * from '../features/visitors/server/auth'
export { assignVisitorGroupAs, giveVisitorGroup, listVisitorGroupOptions, listVisitorMemberships, takeVisitorGroup, visitorGroupsFor } from '../features/visitors/server/groups'
export * from '../features/forms/server/forms'
export { connectFormPlugin, disconnectFormPlugin, listFormPlugins, resendFormSubmission, settleFormDeliveries } from '../features/forms/server/deliveries'
export * from '../features/retention/server/retention'
export * from '../features/consent/server/consent'
export * from '../features/privacy/server/privacy'
export * from '../features/errors/server/errors'
export * from '../features/errors/server/alerts'
export type { PaymentProvider } from '../features/payments/server/providers/types'
export { createMollieProvider } from '../features/payments/server/providers/mollie'
