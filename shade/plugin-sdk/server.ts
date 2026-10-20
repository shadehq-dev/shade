/*
 * The plugin SDK (`@shadestack/plugin-sdk/server`, decision 0031): everything a plugin's manifest and `server/` part may
 * use from core. Plugins import this and their own folder, nothing else of core; lint and `sdk.test.ts` check it.
 * What is exported here is a promise to plugin authors: add or remove names deliberately, with the plugins guide.
 */
import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import { uuid, type PgColumn } from 'drizzle-orm/pg-core'
import { media } from '../features/media/server'
import { users } from '../features/users/server'
import { assignVisitorGroupAs } from '../features/visitors/server/groups'
import { visitors } from '../features/visitors/server/visitors.sql'
import { asPluginItself, pluginOfContext, type ServiceContext } from '../platform/context'
import { forbidden, unauthorized } from '../platform/errors'
import { assertCan } from '../platform/permissions'
import type { PluginVisitor, PluginVisitorGroup } from '../platform/plugins/define'
import { normalizeUuid } from '../platform/service-helpers'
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
  type PluginUse,
  type PluginVisitor,
  type PluginVisitorGroup,
  type ShadePlugin
} from '../platform/plugins/define'
// Visitor groups (decision 0070): what the manifest's `visitorGroups` declares.
export type { PluginVisitorGroupDefinition, PluginVisitorGroups } from '../platform/plugins/visitor-groups'
export type { PluginMcpTool } from '../features/ai/server/mcp/plugin-slot'
// The admin's parts: pages, sidebar entries and group, dashboard widgets, entry panels, settings sections (decision 0056).
export type { PluginAdmin, PluginAdminPage, PluginPanel, PluginSettingsSection, PluginSidebarEntry, PluginSidebarGroup, PluginWidget, PluginWidgetSize } from '../features/plugin-manager/shared/admin-parts'
// What a plugin's `forms.onSubmission` receives (decision 0055).
export type { PluginFormSubmission } from '../features/forms/shared/forms'

// Services: context, permissions, errors, audit, hooks.
export type { ServiceContext } from '../platform/context'
/**
 * The context for the plugin's own work, acting as itself (decision 0055): `ctx` with the plugin's own actor, which
 * may do exactly what the manifest's `uses` lists, audited as `plugin:<name>`. Core already hands this to the
 * plugin's jobs, its public and visitor routes and its payment handlers. A data source gets its caller's context (a
 * read token, the preview, an editor) and uses this when it reads with the plugin's grants instead:
 * `listEntries(actAsPlugin(ctx), 'shop-products', …)`.
 * - Only ever the plugin core made `ctx` for when it called the plugin's code, never another one. It throws for a
 *   context core did not make (a copy such as `{ ...ctx }`, or one made up), and for one whose `ctx.plugin` the
 *   plugin's code changed: `ctx.plugin` is not what decides. A context derived with `Object.create(ctx, …)` (a
 *   transaction's) is fine.
 * - Not for work an editor started (session routes, hooks an editor caused): keep their context there, so they do
 *   only what they may themselves.
 */
export function actAsPlugin<C extends ServiceContext>(ctx: C): C {
  const plugin = pluginOfContext(ctx)
  if (!plugin || ctx.plugin !== plugin) {
    throw new Error('actAsPlugin needs the context SHADE gave the plugin’s code, unchanged: not a copy, and not another ctx.plugin')
  }
  return asPluginItself(ctx, plugin)
}
/**
 * What every route a plugin's settings section calls to change (or read) the plugin's configuration checks first
 * (decision 0056): FORBIDDEN unless the editor may manage plugins (`plugins.manage`), UNAUTHORIZED without one. Plugin
 * configuration is for admins only, whatever the plugin's own actions say: those can be granted to editors and to
 * custom roles, `plugins.manage` never. Hiding the section's tab from others is a convenience; this is the check. (Or
 * save through core's `PUT /api/plugins/catalog/<name>/settings`, which checks it itself.)
 */
export function assertPluginAdmin(ctx: Pick<ServiceContext, 'actor'>): void {
  assertCan(ctx.actor, 'plugins.manage')
}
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
/**
 * A column referring to a visitor's account (decision 0053), such as the owner of a wishlist. The rows go with the
 * account (on delete cascade), and the table must be in the `tables` of one of the plugin's `personalData` sources
 * that erases, or the plugin does not load.
 */
export const visitorReference = (name: string) => uuid(name).references(() => visitors.id, { onDelete: 'cascade' })
/**
 * The where-clause for "only this visitor's rows" on a `visitorReference` column (decision 0053):
 * - with a visitor route's `request.visitor`, the rows of that account;
 * - with `{ email }` (a `personalData` source's `find` and `erase`), the rows of the account with that address.
 * Without a visitor (a public route, a missing session) it throws UNAUTHORIZED instead of matching every row.
 */
export function ownedBy(column: PgColumn, visitor: Pick<PluginVisitor, 'id'> | Pick<PluginVisitor, 'email'> | null | undefined): SQL {
  if (visitor && 'id' in visitor && typeof visitor.id === 'string' && visitor.id) return eq(column, visitor.id)
  if (visitor && 'email' in visitor && typeof visitor.email === 'string' && visitor.email.trim()) {
    // Addresses are stored lowercase.
    return sql`${column} in (select ${visitors.id} from ${visitors} where ${visitors.email} = ${visitor.email.trim().toLowerCase()})`
  }
  throw unauthorized('Sign in first')
}
/**
 * The where-clause for "rows in a scope where this visitor has this ability" (decision 0070), on a column holding a
 * scope's id (a booking's location), beside `ownedBy`:
 * - `visitor` is a visitor route's `request.visitor`, whose groups core read from the memberships for this request;
 * - `ability` is one of the plugin's own (`bookings.read`) or one a plugin it requires gives through a shared group
 *   (`appointments:bookings.read`), named as `request.visitor.groups` names them;
 * - only memberships with a scope count: a group without one gives its abilities on routes, never rows here. Without
 *   such a membership it matches no row; a scope that is no valid id of a uuid column matches none either.
 * Without a visitor (a public route, a missing session) it throws UNAUTHORIZED instead of matching every row.
 */
export function inScope(column: PgColumn, visitor: Pick<PluginVisitor, 'id' | 'groups'> | null | undefined, ability: string): SQL {
  if (!visitor || typeof visitor.id !== 'string' || !visitor.id) throw unauthorized('Sign in first')
  const groups: readonly PluginVisitorGroup[] = Array.isArray(visitor.groups) ? visitor.groups : []
  const given = groups.filter(group => Array.isArray(group.abilities) && group.abilities.includes(ability) && typeof group.scope === 'string').map(group => group.scope!)
  // A scope that is no id of a uuid column (a table whose ids changed type) matches no row, instead of failing the query.
  const scopes = [...new Set(column.columnType === 'PgUUID' ? given.filter(scope => normalizeUuid(scope) !== null) : given)]
  return scopes.length ? inArray(column, scopes) : sql`false`
}
/**
 * Gives or takes one of the plugin's own visitor groups (decision 0070), for a visitor whose group `assigns` it: the
 * only way a plugin gives groups. `by` is the visitor route's `request.visitor`; core checks, from the memberships now:
 * - the group is this plugin's (never another plugin's, shared or not), and one of `by`'s groups of this plugin
 *   `assigns` it, which is always a group below their own;
 * - for a group with a scope, `scope` is a row of its scope table where `by` has that group (or `by`'s group has no
 *   scope);
 * - never `by`'s own groups; only an account with a confirmed address, by id or address (`{ email }`).
 * FORBIDDEN, NOT_FOUND or VALIDATION otherwise. Audited as `visitors.groups`, naming the visitor who did it; giving a
 * group that assigns others raises a security alert. `changed` is false when nothing was to change. Only with the
 * context SHADE gave the plugin's code (as `actAsPlugin`), on a visitor route, for the visitor who called it: in a
 * job, on a public or session route, or with `by` naming anyone else, FORBIDDEN.
 */
export async function assignVisitorGroup(ctx: ServiceContext, by: Pick<PluginVisitor, 'id'> | null | undefined, change: { visitor: { id: string } | { email: string }, group: string, scope?: string | null, take?: boolean }): Promise<{ changed: boolean }> {
  const plugin = pluginOfContext(ctx)
  if (!plugin || ctx.plugin !== plugin) throw new Error('assignVisitorGroup needs the context SHADE gave the plugin’s code, unchanged: not a copy, and not another ctx.plugin')
  if (!by || typeof by.id !== 'string' || !by.id) throw forbidden('Only a signed-in visitor gives groups')
  return assignVisitorGroupAs(ctx, plugin, by.id, change)
}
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
/*
 * Content services (decision 0055): core's own, so each call checks the permission, validates its input, writes in a
 * transaction and is audited as the context's actor. That is the editor on session routes and in hooks an editor
 * caused (their own rights, never more), and the plugin itself in its jobs, its public and visitor routes, its
 * payment handlers and its hooks for another plugin's work, which may do what the manifest's `uses` lists
 * (`collections.posts.read`, `media.upload`) and nothing else. The audit log names it `plugin:<name>`.
 */
export { createEntry, deleteEntry, getEntry, listEntries, publishEntry, saveEntry, unpublishEntry } from '../features/entries/server'
export type { Entry } from '../features/entries/shared/entries'
export { getMedia, listMedia, uploadMedia, type UploadedFile } from '../features/media/server'
export type { Media } from '../features/media/shared/media'
export type { PublishCheck } from '../features/entries/server/publish-checks'
export type { DataSource } from '../features/data/server/sources'
export { itemPathsOf } from '../features/paths/server'
export { isSitePath } from '../features/redirects/server'
export { readSiteSettings } from '../features/settings/server/settings'
export { getPluginSettings } from '../features/plugin-manager/server/plugins'

// Foundation services (decision 0012).
export { languageGroups, sendEmail } from '../features/email/server/email'
export { cancelPayment, createCheckout, getPaymentById, refundPayment } from '../features/payments/server/payments'
export { availableSlots, cancelBooking, ensureCalendar, reserveSlot, updateCalendar } from '../features/scheduling/server/scheduling'
export { addDays, localParts, zonedInstant } from '../platform/time'
