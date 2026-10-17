/*
 * The plugin SDK (`@shadecms/plugin-sdk/server`, decision 0031): everything a plugin's manifest and `server/` part may
 * use from core. Plugins import this and their own folder, nothing else of core; lint and `sdk.test.ts` check it.
 * What is exported here is a promise to plugin authors: add or remove names deliberately, with the plugins guide.
 */
import { uuid } from 'drizzle-orm/pg-core'
import { media } from '../features/media/server'
import { users } from '../features/users/server'
// Every part of the manifest (each feature's slot declares its own, decision 0048).
import '../exports/plugin-slots'

export * from './shared'

// The manifest.
export {
  definePlugin,
  type HttpMethod,
  type PluginAction,
  type PluginGuard,
  type PluginRequest,
  type PluginRoute,
  type PluginSidebarEntry,
  type ShadePlugin
} from '../platform/plugins/define'
export type { PluginMcpTool } from '../features/ai/server/mcp/plugin-slot'

// Services: context, permissions, errors, audit, hooks.
export type { ServiceContext } from '../platform/context'
export { SHADE_VERSION } from '../platform/version'
export { assertCan } from '../platform/permissions'
export { ShadeError, conflict, forbidden, isShadeError, notFound, parseInput, unauthorized, validation } from '../platform/errors'
export { recordAudit, SYSTEM_ACTOR_ID } from '../features/audit/server/audit'
export type { HookHandler, HookName, HookPayloads } from '../platform/hooks'
export { likePattern, normalizeUuid, pageOf, toIso, toIsoOrNull } from '../platform/service-helpers'

// The database: the plugin's own tables use these columns. Core's tables are not part of the SDK (decision 0050): a
// plugin reads and writes core's data through the services below; tests seed it through `testing`'s `tables`.
export type { DbOrTx } from '../platform/db'
export { createdAt, id } from '../platform/db/columns'
/** The core tables a collection's columns may refer to (image and file fields: `media`), for `shade-plugin collections`. */
export const collectionReferences = { media }
/** A column referring to an editor (`created_by`, `updated_by`), set to null when the editor is deleted. */
export const userReference = (name: string) => uuid(name).references(() => users.id, { onDelete: 'set null' })
// The columns of collections' tables, for the file `shade-plugin collections` generates from a plugin's collections.
export {
  auditColumns,
  childColumns,
  entryId,
  linkKindCheck,
  localeColumns,
  publishingColumns,
  singletonCheck,
  singletonId,
  versionColumns,
  versionIntegerParent,
  versionUuidParent
} from '../features/entries/server/collection-columns.sql'

// Content and publishing.
export { listPublicEntries } from '../features/entries/server/collections'
export type { PublishCheck } from '../features/entries/server/publish-checks'
export type { DataSource } from '../features/data/server/sources'
export { itemPathsOf } from '../features/publishing/server/items'
export { isSitePath } from '../features/redirects/server'
export { readSiteSettings } from '../features/settings/server/settings'
export { getPluginSettings } from '../features/plugin-manager/server/plugins'

// Foundation services (decision 0012).
export { languageGroups, sendEmail } from '../features/email/server/email'
export { cancelPayment, createCheckout, getPaymentById, refundPayment } from '../features/payments/server/payments'
export { availableSlots, cancelBooking, ensureCalendar, reserveSlot, updateCalendar } from '../features/scheduling/server/scheduling'
export { addDays, localParts, zonedInstant } from '../platform/time'
