/*
 * The module SDK (`@shadestack/module-sdk/server`, decision 0012): everything a module's manifest and `server/` part may
 * use from core. Modules import this and their own folder, nothing else of core; lint and `sdk.test.ts` check it.
 * What is exported here is a promise to module authors: add or remove names deliberately, with the modules guide.
 */
import { and, eq, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { PgTransaction, uuid, type PgColumn } from 'drizzle-orm/pg-core'
import { advisoryLock } from '../kernel/db/locks.ts'
import { accountsForModules, entryTrashForModules, organisationMembersForModules } from '../kernel/upgrades/narrow-views.ts'
import { findMediaTypes as mediaTypes, mediaIdsByFilename as mediaIdsByName, publicMediaById } from '../modules/media/media/server/index.ts'
import { accountsHoldingRole, assignAccountRoleAs } from '../modules/accounts/accounts/server/roles.ts'
import { contacts, fiscalRecords, media, teamMembers, accounts, organisations } from '../exports/tables-all.ts'
import { asModule, moduleOfContext, principalActorOf, requireModuleOfContext, type ServiceContext as CoreServiceContext } from '../kernel/context.ts'
import type { EmailDriver, FilesDriver, PreviewTokens, ProgramHost, RebuildTrigger } from '../kernel/ports.ts'
import { forbidden, unauthorized } from '../kernel/errors.ts'
import { assertCan, entriesConditionOf } from '../kernel/permissions.ts'
import { memberGroupsOf, teamMemberNames as memberNames } from '../modules/team/team/server/index.ts'
import { teamMemberIdOf } from '../kernel/actor.ts'
import type { Action } from '../kernel/actions.ts'
import type { Paginated } from '../kernel/common.ts'
import type * as z from 'zod'
import type { McpToolSpec } from '../modules/ai/ai/server/mcp/spec.ts'
import type { ModuleMcpTool } from '../modules/ai/ai/server/mcp/manifest.ts'

import { recordError } from '../modules/errors/errors/server/index.ts'
import type { PublishedMedia } from '../modules/media/media/shared/media.ts'
import type { ModuleAccount, ModuleAccountRole } from '../kernel/modules/define.ts'
import { normalizeUuid } from '../kernel/service-helpers.ts'
import { messagesFrom, moduleCatalogue, textsIn as catalogueTextsIn, type Messages } from '../kernel/messages.ts'
// Every part of the manifest (each feature declares its own part, decision 0003).
import '../exports/manifest-parts.ts'
import type { ErrorLevel } from '../modules/errors/errors/shared/errors.ts'
import { organisationsOfMember } from '../modules/accounts/accounts/server/organisation-members.ts'
import { trashedEntryIds as entriesInTrash } from '../modules/content/entries/server/index.ts'
import { hasPublicAddress as hasAddress, isSitePath as sitePath, itemPathsOf as itemPaths } from '../modules/content/paths/server/index.ts'
import { readSiteSettings as siteSettings } from '../modules/settings/settings/server/settings.ts'
import { recordAudit as auditEntry } from '../kernel/events/index.ts'
import { versionsAwaitingPublish as awaitingPublish } from '../modules/content/entries/server/waiting.ts'
import { lockLatestVersion as latestVersionLocked } from '../modules/content/entries/server/collections.ts'
import { languageGroups as emailLanguageGroups } from '../modules/email/email/server/email.ts'
import { handleFirst } from './handle-first.ts'

export * from './shared.ts'

// The manifest.
export {
  defineModule,
  type HttpMethod,
  type InstalledModuleAction,
  type ModuleGuard,
  type ModuleRequest,
  type ModuleRoute,
  type ModuleSchedule,
  type InstalledModuleUse,
  type ModuleAccount,
  type ModuleAccountRole,
  type ShadeModule
} from '../kernel/modules/define.ts'
// Account roles (decision 0014): what the manifest part `accounts` declares.
export type { ModuleAccountProfile, ModuleAccountRoleDefinition, ModuleAccountRoles, ModuleAccounts, AccountsRolesGiveGrant } from '../kernel/modules/account-roles.ts'
// Module roles: the team roles `permissions.roles` declares.
export type { ModuleTeamRole, TeamRolesGiveGrant } from '../kernel/modules/team-roles.ts'
export type { ModuleMcpTool } from '../modules/ai/ai/server/mcp/manifest.ts'
export type { McpToolSpec as ModuleMcpToolSpec } from '../modules/ai/ai/server/mcp/spec.ts'
/**
 * An MCP tool for the manifest's `mcp.tools` (experimental): `safe-for-ai` unless `exposure` says `admin-only`. Core
 * parses the input with `spec.input` before it calls the handler, which TypeScript cannot relate to the one handler type
 * of every tool: that is the one cast, here, so a module's list of tools needs none.
 */
export function defineMcpTool<I extends z.ZodObject>(spec: McpToolSpec<I>, exposure: ModuleMcpTool['exposure'] = 'safe-for-ai'): ModuleMcpTool {
  return { spec: spec as unknown as ModuleMcpTool['spec'], exposure }
}
// A module's own shape in an instance's export (decision 0007 point 11.4): the manifest's `export`.
export type { ModuleExportBody, ModuleExportWrite } from '../features/instance-export/server/manifest.ts'
// The capabilities declaration (decision 0011), and the module platform's types ahead of the parts that use them
// (decision 0013): processes, the health check, a route's cache and kv.
export type { CapabilityData, CapabilityNeed, ModuleCapabilities, ProcessParams } from '../kernel/modules/capabilities/index.ts'
export type { ModuleHealthCheck, ModuleRouteCache, ModuleThreadTask } from '../kernel/modules/define.ts'
// Incoming webhooks (decision 0002 point 9.9, batch C1), experimental until a second, different module uses them: a
// route's `webhook` (signed: plain HMAC, Stripe, Standard Webhooks), and verifying an unsigned one by fetching back.
export type { ModuleRouteWebhook } from '../kernel/modules/define.ts'
export { verifyByFetchingBack, type FetchBackOptions, type FetchBackVerdict, type WebhookScheme } from '../kernel/protection/webhooks.ts'
export type { ModuleProcess } from '../kernel/processes/supervisor.ts'
// Long-lived connections out of a process (decision 0014 point 13): `ctx.connections.open(url, options)`, under the `network` capability's `streams`.
export type { Connection, ConnectionCloseReason, ConnectionHandlers, ConnectionKind, ConnectionOptions, Connections, ConnectionState } from '../kernel/ports.ts'
// A standard WebSocket over them (decision 0014 point 13.6), experimental until a second module uses sockets: `moduleSocket(ctx, url, options)`.
export { moduleSocket, type ModuleWebSocket, type ModuleWebSocketOptions } from '../modules/packages/packages/server/module-socket.ts'
// Slow work in a worker thread with a time and a memory budget (decision 0013 point 21): the manifest's `threadTasks`.
export { runThreadTask } from '../kernel/modules/thread-tasks.ts'
// Text taken clean of personal and secret data, as the logger and the error log do; `{ strict: true }` also hides IBANs, UUIDs and long numbers (decision 0018 point 11.6).
export { scrub } from '../kernel/scrub.ts'
// JSON text with object keys sorted at every level and `undefined` written as `null`: equal data gives equal text, for fingerprints and comparisons.
export { stableJson } from '../kernel/canonical-json.ts'
export type { ThreadTaskResult } from '../kernel/ports.ts'
// Forwarding errors to a server the client chose, before core's own error reporting (decision 0018 point 11.5): the manifest's `errorForwarding`.
export type { ModuleErrorForwarding } from '../modules/errors/errors/server/manifest.ts'
export type { ErrorForwardAnswer } from '../modules/errors/errors/server/forwarding.ts'
export type { ReportedError } from '../kernel/ports.ts'
// How bad a reported error is (decision 0018 point 2): `reportError(ctx, error, scope, { level: 'warning' })`.
export type { ErrorLevel } from '../modules/errors/errors/shared/errors.ts'
// The logger on a module's context, `ctx.log` (decision 0018 point 11.2).
export type { Logger as ModuleLogger } from '../kernel/log.ts'
// Spans on a module's context, `ctx.trace` (decision 0018 point 11.3).
export type { SpanAttributes as ModuleSpanAttributes, TraceFn as ModuleTrace } from '../kernel/trace.ts'
export type { KvValue, ModuleKv } from '../modules/kv/kv/server/kv.ts'
export type { ModuleFile, ModuleFileInfo, ModuleFiles } from '../modules/files/files/server/files.ts'
// The admin's parts: pages, sidebar entries and group, dashboard widgets, entry panels, settings sections (decision 0012).
export type { ModuleAdmin, ModuleAdminPage, ModuleListAction, ModulePanel, ModuleSettingsSection, ModuleSidebarEntry, ModuleSidebarGroup, ModuleWidget, ModuleWidgetSize } from '../modules/packages/packages/shared/index.ts'
// The entry editor's actions and chips and the entry list's columns (E4 point 3; experimental).
export type { ModuleEntryColumn, ModuleEntryColumnValues, ModuleEntrySlot } from '../modules/packages/packages/shared/index.ts'
// What waits for the editor in the module, in the Inbox (decision 0012 point 12).
export type { ModuleInboxItem, ModuleInboxItems, ModuleInboxSource } from '../modules/packages/packages/shared/index.ts'
// What the admin's search finds in the module (decision 0012 point 12).
export type { ModuleSearchItem, ModuleSearchItems, ModuleSearchSource } from '../modules/packages/packages/shared/index.ts'

// Services: context, permissions, errors, audit.

/**
 * The context a module's code gets, as the SDK promises it (decision 0012). RS10f: core's `ServiceContext` names no
 * module, so the five service ports are not fields of the kernel's context — but a module's context carries them,
 * as lazy getters over the ports the API registered with the kernel at start (read through the owning module's front
 * door), which is what these fields are here.
 */
export interface ServiceContext extends CoreServiceContext {
  /** Where uploaded files live (local or S3): the files module's driver port. Optional in the type so a core context stays assignable; on a module's context the kernel supplies it. */
  files?: FilesDriver
  /** Asks the frontends to rebuild: the delivery module's rebuild trigger port. Optional in the type so a core context stays assignable; on a module's context the kernel supplies it. */
  rebuild?: RebuildTrigger
  /** Delivers email instead of the configured driver (tests, local development): the email module's mail port. */
  mail?: EmailDriver
  /** Signs and reads preview tokens with the instance's secret: content's preview tokens port. */
  previews?: PreviewTokens
  /** The host of the client's programs, when the instance has one: the programs module's host port. */
  programHost?: ProgramHost
}
// A context on a transaction, still the module's own: what is written with it is kept exactly when the change is, and
// what `afterCommit` is given runs once it is (waking the worker, realtime updates to pages).
export { afterCommit, inTransaction, withDb } from '../kernel/context.ts'
/**
 * Holds the calling module's lock `key` until the transaction `ctx.db` is on ends (concurrency pass, 13 November 2026):
 * for a rule over several rows of the module's own tables, or over a row that doesn't exist yet, such as "no redirect
 * loops". Take it first in the transaction, then read, check and write; every transaction that writes what the rule
 * covers takes the same key, and the second waits until the first is over. Taking it again in one transaction is fine.
 * - The key is the module's own (`package:<name>:<key>`, for the module SHADE made `ctx` for), so it never waits on, or
 *   holds up, SHADE's own locks or another module's.
 * - Only on a transaction (`inTransaction`, or `withDb(ctx, tx)` in a check core gives `tx`): on the database handle
 *   the lock would be released at once. It throws there, and for a context SHADE did not make for a module.
 * Where a unique index can hold the rule, prefer the index: it holds against a writer that forgot the lock too.
 */
export async function lockKey(ctx: ServiceContext, key: string): Promise<void> {
  const plugin = requireModuleOfContext(ctx, 'lockKey')
  if (typeof key !== 'string' || !key) throw new Error('lockKey needs a key')
  if (!(ctx.db instanceof PgTransaction)) throw new Error('lockKey needs a transaction (inTransaction, or withDb on one): on the database handle the lock is released at once')
  await advisoryLock(ctx.db, `package:${plugin}:${key}`)
}
/**
 * The context for the module's own work, acting as itself (decision 0011): `ctx` with the module's own actor, which
 * may do exactly what the manifest's `uses` lists, audited as `package:<name>`. Core already hands this to the
 * module's schedules, its public and account routes and its payment handlers. A data source gets its caller's context (a
 * read token, the preview, an editor) and uses this when it reads with the module's grants instead:
 * `listEntries(actAsModule(ctx), 'shop-products', …)`.
 * - Only ever the module core made `ctx` for when it called the module's code, never another one. It throws for a
 *   context core did not make (a copy such as `{ ...ctx }`, or one made up), and for one whose `ctx.plugin` the
 *   module's code changed: `ctx.plugin` is not what decides. A context on a transaction (`withDb`, `inTransaction`)
 *   is fine.
 * - Not for work an editor started (session routes): keep their context there, so they do
 *   only what they may themselves.
 */
export function actAsModule<C extends ServiceContext>(ctx: C): C {
  const plugin = moduleOfContext(ctx)
  if (!plugin || ctx.plugin !== plugin) {
    throw new Error('actAsModule needs the context SHADE gave the module’s code, unchanged: not a copy, and not another ctx.plugin')
  }
  return asModule(ctx, plugin)
}
/**
 * What every route a module's settings section calls to change (or read) the module's configuration checks first
 * (decision 0012): FORBIDDEN unless the editor may manage modules (`packages.manage`), UNAUTHORIZED without one. Module
 * configuration is for admins only, whatever the module's own actions say: those can be granted to editors and to
 * custom roles, `packages.manage` never. Hiding the section's tab from others is a convenience; this is the check. (Or
 * save through core's `PUT /api/packages/catalog/<name>/settings`, which checks it itself.)
 */
export function assertModuleAdmin(ctx: Pick<ServiceContext, 'actor'>): void {
  assertCan(ctx.actor, 'packages.manage')
}
export { SHADE_VERSION } from '../kernel/version.ts'
export { assertCan, can } from '../kernel/permissions.ts'
// Each helper also takes a message by key first (decision 0003 point 19): `{ key, params }`, the key under `<module>.errors.`.
export { ShadeError, conflict, forbidden, isShadeError, notFound, parseInput, unauthorized, validation, type MessageKey } from '../kernel/errors.ts'
export { SYSTEM_ACTOR_ID } from '../kernel/actor.ts'
export const recordAudit = handleFirst(auditEntry)
// A refusal recorded once per window, and the alert rule over it (decision 0018 point 6; experimental): the
// manifest part `alerts`. The kernel's `recordRefusal` emits it on the bus since RS4d.
export { recordModuleRefusal, type ModuleRefusal } from '../kernel/events/index.ts'
export type { ModuleAlertRule } from '../modules/errors/errors/server/manifest.ts'
// The team member behind a change (`createdBy`), or null for the system and for the module acting as itself.
export { teamMemberIdOf }

/**
 * The `entries` condition of the caller's grant of `action` (decision 0010 points 2 and 8), for a module's queries on
 * its own tables: `own` (only rows the team member created) or `group` (rows of their team groups, and their own), with
 * the member and their groups; null when the grant reaches every row, and for a caller who is no team member (a module's
 * own actor, a program, core's own work). Check the action first (`assertCan`); this only narrows. A collection's
 * entries need nothing: the entry services apply it. Who the caller is comes from the principal SHADE made the request
 * with, never from an `actor` set on a context made over it; their groups are read once a request. Experimental in 0.1.
 */
export type EntriesCondition = { entries: 'own', member: string } | { entries: 'group', member: string, groups: string[] }

/** The caller's `entries` condition on `action` (`EntriesCondition`), or null. Experimental in 0.1. */
export async function conditionsOf(ctx: Pick<ServiceContext, 'db' | 'actor'>, action: Action): Promise<EntriesCondition | null> {
  const actor = principalActorOf(ctx)
  const member = teamMemberIdOf({ actor })
  const entries = member ? entriesConditionOf(actor, action) : null
  if (!member || !entries) return null
  return entries === 'own' ? { entries, member } : { entries, member, groups: await memberGroupsOf(ctx, member) }
}
export { likePattern, normalizeUuid, pageOf, toIso, toIsoOrNull } from '../kernel/service-helpers.ts'

// The database: the module's own tables use these columns. Core's tables are not part of the SDK (decision 0012): a
// module reads and writes core's data through the services below; tests seed it through `testing`'s `tables`.
export type { DbOrTx } from '../kernel/db/index.ts'
export { createdAt, id } from '../kernel/db/columns.ts'
/** The core tables a collection's columns may refer to (image and file fields: `media`), for `shade-module collections`. */
export const collectionReferences = { media }
/** A column referring to a team member (`created_by`, `updated_by`), set to null when the team member is deleted. */
export const teamMemberReference = (name: string) => uuid(name).references(() => teamMembers.id, { onDelete: 'set null' })
/**
 * A column referring to an account's account (decision 0014), such as the owner of a wishlist. The rows go with the
 * account (on delete cascade), and the table must be in the `tables` of one of the module's `personalData` sources
 * that erases, or the module does not load.
 */
export const accountReference = (name: string) => uuid(name).references(() => accounts.id, { onDelete: 'cascade' })
/**
 * A column referring to an organisation (decision 0009 point 26): a row the organisation owns, such as a client portal's
 * document. It goes with the organisation (on delete cascade), never with one person, so the table must be in the
 * `tables` of one of the module's `personalData` sources (one that finds it for a person, and says it is the
 * organisation's), or the module does not load. `{ keep: true }` is for a row the law keeps (an order): the column
 * becomes null when the organisation is deleted, so the row copies what it must still say, such as the name.
 * Experimental.
 */
export const organisationReference = (name: string, options: { keep?: boolean } = {}) =>
  uuid(name).references(() => organisations.id, { onDelete: options.keep ? 'set null' : 'cascade' })
/**
 * The where-clause for "only this account's rows" on a `accountReference` column (decision 0014):
 * - with an account route's `request.account`, the rows of that account;
 * - with `{ email }` (a `personalData` source's `find` and `erase`), the rows of the account with that address.
 * Without an account (a public route, a missing session) it throws UNAUTHORIZED instead of matching every row.
 */
export function ownedBy(column: PgColumn, account: Pick<ModuleAccount, 'id'> | Pick<ModuleAccount, 'email'> | null | undefined): SQL {
  if (account && 'id' in account && typeof account.id === 'string' && account.id) return eq(column, account.id)
  if (account && 'email' in account && typeof account.email === 'string' && account.email.trim()) {
    // Addresses are stored lowercase.
    // Read through the narrow view of accounts (only `id` and `email`), which shows rows to a module whose tables refer to accounts.
    return sql`${column} in (select ${accountsForModules.id} from ${accountsForModules} where ${accountsForModules.email} = ${account.email.trim().toLowerCase()})`
  }
  throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
}
// Contacts (decision 0002 point 24), experimental until a second, different module's data refers to them: one contact per
// email address, kept by core, which a module's rows refer to instead of keeping a bare address.
export { confirmContact, findOrAddContact } from '../modules/contacts/contacts/server/contacts.ts'
// Codes and signed links (decision 0002 point 21.8), experimental until a second, different module uses them: a secret for
// one purpose, expiring, kept as a hash, redeemed atomically under a use limit; and the page a link opens.
export { issueCode, issueLink, peekCode, redeemCode, releaseCode } from '../modules/business/codes/server/index.ts'
export type { LinkPurpose, ModuleLinks } from '../modules/business/codes/server/index.ts'
export type { IssueCodeInput, IssueTypedCodeInput, LinkChoice, LinkView, PeekedCode, RedeemCodeInput, RedeemedCode, ReleaseCodeInput } from '../modules/business/codes/shared/index.ts'
// Numbering (decision 0002 point 21.7), experimental until a second, different module uses it: the next number of one of
// the module's gap-free series per year (`2026-0001`), taken in the caller's transaction.
export { nextNumber, type NextNumberOptions, type TakenNumber } from '../modules/business/numbering/server/index.ts'
// Locations (decision 0002 point 21.3), experimental until a second, different module uses them: the business's main
// location, its own address (the seller on an invoice).
export { mainLocation } from '../modules/business/locations/server/index.ts'
// The country of an IP address (decision 0002 point 21.3), experimental until a second, different module uses it: looked up
// on the instance in DB-IP's IP to Country Lite (CC BY 4.0), whose month to credit is `ipCountriesMonth()`.
export { countryOfIp, ipCountriesMonth } from '../modules/business/locations/server/index.ts'
// Visitors without knowing who they are (batch ES3), experimental until a second, different module uses them: a keyed
// key for an IP address mixed with its purpose (and a day, when given), and whether a user agent is a bot.
export { isBot, visitorKey, type VisitorKeyOptions } from '../kernel/visitors.ts'
// Tax (decision 0002 point 21.6), experimental until a second, different module uses it: the business's VAT rates in force,
// a VAT number checked (in VIES when the business switched it on), and what a module gives the One-Stop-Shop report
// (the manifest part `taxSales`).
export { checkVatNumber, vatRatesAt, type TaxSale, type TaxSalesSource } from '../modules/business/tax/server/index.ts'
// Fiscal records (decision 0002 point 21.9), experimental until a second, different module uses them: a document the law
// keeps, issued in the change's transaction with the next number of the module's series, never changed, kept until its
// end date.
// The lifecycle guard (decision 0002 point 21.10), experimental until a second, different module uses it: a transition table
// whose `move` writes a status only from a source status, with its audit entry and event in the same transaction.
export { defineLifecycle, type Lifecycle, type LifecycleMove, type LifecycleTable } from '../modules/business/lifecycle/server/index.ts'
// Holds (decision 0002 point 21.5), experimental until a second, different module uses them: N of the module's resource
// until an expiry, or a time range of it, under a lock per resource; confirm, release, a quota per holder, live counts.
export { confirmHold, extendGroup, groupHolds, heldCount, heldCounts, heldRanges, hold, holdsTopic, peakHeld, releaseGroup, releaseHold, type CountOptions, type HeldRange, type Hold, type HoldInput, type HoldStatus, type TimeRange } from '../modules/business/holds/server/index.ts'
// Waitlists, a feature of holds (decision 0002 point 21.5): ordered claims, offered room as holds that expire.
export { acceptOffer, claim, groupClaims, offerNext, withdrawClaim, type Claim, type ClaimInput, type ClaimStatus, type Offer, type OfferOptions } from '../modules/business/holds/server/index.ts'
// Terms acceptance (decision 0002 point 21.11), experimental until a second, different module uses it.
export { acceptTerms, termsVersion, type AcceptTermsInput, type TermsAcceptance } from '../modules/business/terms/server/index.ts'
export { fiscalRecordFile, issueFiscalRecord, type FiscalRecordFile, type IssuedFiscalRecord, type IssueFiscalRecordInput } from '../modules/business/fiscal-records/server/index.ts'
/**
 * A column referring to a fiscal record the module issued. Nullable: once the record's end date has passed, retention
 * deletes it and the column becomes null (the document is no longer kept). Experimental.
 */
export const fiscalRecordReference = (name: string) => uuid(name).references(() => fiscalRecords.id, { onDelete: 'set null' })
/**
 * A column referring to a contact (decision 0002 point 24): the person an order or a booking is for, with or without an
 * account. The table must be in the `tables` of one of the module's `personalData` sources that erases, or the module
 * does not load; that source finds and erases by the `contactIds` it is given. A contact is never deleted while a row
 * refers to it (on delete restrict): rows the law keeps keep their contact. Experimental.
 */
export const contactReference = (name: string) => uuid(name).references(() => contacts.id, { onDelete: 'restrict' })
/**
 * The address of the contact a `contactReference` column refers to, as an SQL expression to select or filter on
 * (`email: contactEmail(orders.contactId)`, `ilike(contactEmail(orders.contactId), pattern)`). Experimental.
 */
export { contactEmail } from '../modules/contacts/contacts/server/contacts.ts'
/** Whether the contact a `contactReference` column refers to confirmed its address, as an SQL expression. Experimental. */
export { contactConfirmed } from '../modules/contacts/contacts/server/contacts.ts'
/**
 * The where-clause for "only this account's rows" on a `contactReference` column (decision 0002 point 24): the rows of the
 * contacts linked to the account's account or of their address, which is confirmed (`request.account`). Without an account it
 * throws UNAUTHORIZED instead of matching every row. Experimental.
 */
export function ownedByContact(column: PgColumn, account: Pick<ModuleAccount, 'id' | 'email'> | null | undefined): SQL {
  if (!account || typeof account.id !== 'string' || !account.id || typeof account.email !== 'string' || !account.email.trim()) {
    throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  }
  return sql`${column} in (select ${contacts.id} from ${contacts} where ${contacts.accountId} = ${account.id} or ${contacts.email} = ${account.email.trim().toLowerCase()})`
}
/**
 * The organisations the signed-in account belongs to (decision 0009), by name, with its place in each (`rank`: owner,
 * manager or member): what a page offers to order or act for, the name a row copies when the law keeps it
 * (`organisationReference(name, { keep: true })`), and who may change the organisation's own settings of the module
 * (its owners and managers). What the account may do in each is its roles per organisation (`request.account.roles`).
 * Without an account it throws UNAUTHORIZED. Experimental.
 */
export async function organisationsOf(ctx: Pick<ServiceContext, 'db'>, account: Pick<ModuleAccount, 'id'> | null | undefined): Promise<{ id: string, name: string, rank: 'owner' | 'manager' | 'member' }[]> {
  if (!account || typeof account.id !== 'string' || !account.id) throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  return organisationsOfMember(ctx, account.id)
}

/**
 * The accounts that hold one of the module's own roles (decision 0014), in one scope when `scope` is given (an
 * organisation, a location), with a confirmed address: whom a module tells (an organisation's approvers that an order
 * waits). Only the module's own roles, with the context SHADE gave its code. For a role per organisation, only its
 * members. Paged (RS5i): `query` takes `page`/`perPage`, the first 100 by default, and the answer says `total`.
 * Experimental.
 */
export async function accountsWithRole(ctx: ServiceContext, role: string, scope?: string | null, query?: { page?: number, perPage?: number }): Promise<Paginated<{ id: string, email: string, name: string }>> {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'common.errors.forbidden' }, 'accountsWithRole needs the context SHADE gave the module\u2019s code')
  return accountsHoldingRole(ctx, plugin, role, scope ?? null, query)
}

/**
 * The where-clause for "rows of the account's organisations" on an `organisationReference` column (decision 0009
 * point 26), the organisation's twin of `ownedBy`:
 * - with an account route's `request.account` and an `ability`, the rows of the organisations the account belongs to
 *   where one of its roles per organisation gives that ability (`inScope`, and the membership checked now);
 * - with `{ email }` (a `personalData` source's `find`), the rows of every organisation the account with that address
 *   belongs to.
 * Without an account it throws UNAUTHORIZED instead of matching every row. Experimental.
 */
export function ownedByOrganisation(column: PgColumn, account: Pick<ModuleAccount, 'id' | 'roles'> | Pick<ModuleAccount, 'email'> | null | undefined, ability?: string): SQL {
  if (account && 'id' in account && typeof account.id === 'string' && account.id) {
    if (!ability) throw new Error('ownedByOrganisation needs the ability on an account route: the rows where a role per organisation gives it')
    const member = sql`${column} in (select ${organisationMembersForModules.organisationId} from ${organisationMembersForModules} where ${organisationMembersForModules.accountId} = ${account.id})`
    return and(inScope(column, account, ability), member)!
  }
  if (account && 'email' in account && typeof account.email === 'string' && account.email.trim()) {
    return sql`${column} in (select ${organisationMembersForModules.organisationId} from ${organisationMembersForModules} inner join ${accountsForModules} on ${accountsForModules.id} = ${organisationMembersForModules.accountId} where ${accountsForModules.email} = ${account.email.trim().toLowerCase()})`
  }
  throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
}
/**
 * The where-clause for "rows in a scope where this account has this ability" (decision 0014), on a column holding a
 * scope's id (a booking's location), beside `ownedBy`:
 * - `account` is an account route's `request.account`, whose roles core read from the memberships for this request;
 * - `ability` is one of the module's own (`bookings.read`) or one a module it requires gives through a shared role
 *   (`appointments:bookings.read`), named as `request.account.roles` names them;
 * - only memberships with a scope count: a role without one gives its abilities on routes, never rows here. Without
 *   such a membership it matches no row; a scope that is no valid id of a uuid column matches none either.
 * Without an account (a public route, a missing session) it throws UNAUTHORIZED instead of matching every row.
 */
export function inScope(column: PgColumn, account: Pick<ModuleAccount, 'id' | 'roles'> | null | undefined, ability: string): SQL {
  if (!account || typeof account.id !== 'string' || !account.id) throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  const roles: readonly ModuleAccountRole[] = Array.isArray(account.roles) ? account.roles : []
  const given = roles.filter(role => Array.isArray(role.abilities) && role.abilities.includes(ability) && typeof role.scope === 'string').map(role => role.scope!)
  // A scope that is no id of a uuid column (a table whose ids changed type) matches no row, instead of failing the query.
  const scopes = [...new Set(column.columnType === 'PgUUID' ? given.filter(scope => normalizeUuid(scope) !== null) : given)]
  return scopes.length ? inArray(column, scopes) : sql`false`
}
/**
 * Gives or takes one of the module's own account roles (decision 0014), for an account whose role can give it (`accounts.roles.give`): the
 * only way a module gives roles. `by` is the account route's `request.account`; core checks, from the memberships now:
 * - the role is this module's (never another module's, shared or not), and one of `by`'s roles of this module can give
 *   it, which is always a role below their own;
 * - for a role with a scope, `scope` is a row of its scope table where `by` has that role (or `by`'s role has no
 *   scope);
 * - never `by`'s own roles; only an account with a confirmed address, by id or address (`{ email }`).
 * FORBIDDEN, NOT_FOUND or VALIDATION otherwise. Audited as `accounts.roles`, naming the account who did it; giving a role
 * that can give others raises a security alert. `changed` is false when nothing was to change. Only with the context
 * SHADE gave the module's code (as `actAsModule`), on an account route, for the account who called it: in a schedule, on a
 * public or session route, or with `by` naming anyone else, FORBIDDEN.
 */
export async function assignAccountRole(ctx: ServiceContext, by: Pick<ModuleAccount, 'id'> | null | undefined, change: { account: { id: string } | { email: string }, role: string, scope?: string | null, take?: boolean }): Promise<{ changed: boolean }> {
  const plugin = moduleOfContext(ctx)
  if (!plugin || ctx.plugin !== plugin) throw new Error('assignAccountRole needs the context SHADE gave the module’s code, unchanged: not a copy, and not another ctx.plugin')
  if (!by || typeof by.id !== 'string' || !by.id) throw forbidden({ key: 'accounts.errors.signedInOnly' }, 'Only a signed-in account gives roles')
  return assignAccountRoleAs(ctx, plugin, by.id, change)
}
// The columns of collections' tables, for the file `shade-module collections` generates from a module's collections.
export {
  auditColumns,
  childColumns,
  entryId,
  linkKindCheck,
  localeColumns,
  publishedVersionCheck,
  publishingColumns,
  singletonCheck,
  singletonId,
  versionColumns,
  versionIntegerParent,
  versionUuidParent
} from '../modules/content/entries/server/collection-columns.sql.ts'

// Content and publishing.
export { listPublicEntries } from '../modules/content/entries/server/collections.ts'
/** Experimental: published entries' id, slug, title, dates and named plain fields, in one query (RP2). */
export { listPublishedSummaries } from '../modules/content/entries/server/collections.ts'
/*
 * Content services (decision 0011): core's own, so each call checks the permission, validates its input, writes in a
 * transaction and is audited as the context's actor. That is the editor on session routes (their own rights, never
 * more), and the module itself in its schedules, its public and account routes, its payment handlers and the events it
 * hears (`on`), which may do what the manifest's `uses` lists
 * (`collections.posts.read`, `media.upload`) and nothing else. The audit log names it `package:<name>`.
 */
export { createEntry, deleteEntry, getEntry, listEntries, publishEntry, saveEntry, unpublishEntry } from '../modules/content/entries/server/index.ts'
// The trash (decision 0008 point 14): deleting an entry moves it there. A module that reads its collections' tables itself
// leaves out what is in the trash with `notInTrash`, or names it with `trashedEntryIds`. `notInTrash` reads the trash's
// narrow view inside the module's own statement (`kernel/upgrades/narrow-views.ts`): rows for a module with collections.
export function notInTrash(collection: string, id: SQLWrapper): SQL {
  return sql`not exists (select 1 from ${entryTrashForModules} where ${entryTrashForModules.collection} = ${collection} and ${entryTrashForModules.entryId} = ${id}::text)`
}
export const trashedEntryIds = handleFirst(entriesInTrash)
export type { Entry } from '../modules/content/entries/shared/entries.ts'
// Importing entries from a file (decision 0008 point 15; the import module, batch E5): the dry run's check of one save
// (`checkEntryWrite`), how a cell's text becomes a field's value, entries found by slug, one language's stored text, an
// entry's title, the room the entries limit leaves and media by file name. Experimental until a second module uses them.
export { checkEntryWrite } from '../modules/content/entries/server/collections.ts'
export { entryTitle, fieldFromText, fieldToText, findEntriesBySlug, getEntryText, roomForEntries } from '../modules/content/entries/server/index.ts'
export const mediaIdsByFilename = handleFirst(mediaIdsByName)
// Work a team member starts in a trusted module's session route and the module finishes later on its own jobs as them,
// with their role as it is at each step (decision 0010 point 11). Experimental until a second module uses them.
export { actAsTeamMember, endMemberRun, startMemberRun } from '../modules/team/team/server/member-runs.ts'
// The names of team members by id, for a screen that says who started something (the import's result). Experimental.
export const teamMemberNames = handleFirst(memberNames)
export { getMedia, listMedia, uploadMedia, type UploadedFile } from '../modules/media/media/server/index.ts'
// An SVG the module drew, checked as an upload is and drawn as a PNG of a given size (decision 0012 point 19; the
// website's generated social image). Experimental until a second module uses it.
export { svgToPng } from '../modules/media/media/server/index.ts'
// The type of each media library file, read with the database alone, for a json field's check (a page's images).
export const findMediaTypes = handleFirst(mediaTypes)
export type { Media } from '../modules/media/media/shared/media.ts'
export type { PublishCheck, PublishPrecheck } from '../modules/content/entries/server/publish-checks.ts'
export type { DataSource } from '../features/data/server/sources.ts'
export const itemPathsOf = handleFirst(itemPaths)
export const isSitePath = handleFirst(sitePath)
// Whether a page id has an address on the site (experimental; the forms module keeps a submission's page only then).
export const hasPublicAddress = handleFirst(hasAddress)
export const readSiteSettings = handleFirst(siteSettings)
/**
 * The module's texts for visitors in a page's language (batch ES2; experimental until a second, different module uses
 * them): from its `locales/<language>.json` files, read when it loads, each key from the first of the page's language,
 * its primary code, the site's default language and English that has it; `t(key, values)` fills `{name}` as plain text
 * and throws for a key no file has. `language` is a page's language or an `Accept-Language` header; without it the
 * site's default. `plugin` reads another module's texts (the website module its contributors'); else the calling module's,
 * and it throws outside a module's context.
 */
export async function messages(ctx: ServiceContext, language: string | null | undefined, options: { plugin?: string } = {}): Promise<Messages> {
  const owner = options.plugin ?? moduleOfContext(ctx)
  if (!owner) throw new Error('Texts are a module\'s own: call it on a module\'s context, or name the module')
  const site = await siteSettings(ctx)
  return messagesFrom(moduleCatalogue(owner), language ?? site.languages.default, site.languages.default, owner)
}
/**
 * A key's text in each of the site's languages (or `languages`), each as `messages` finds it: what a text stored per
 * language starts as, such as a starter's words. Same `plugin` as `messages`.
 */
export async function textsIn(ctx: ServiceContext, key: string, options: { languages?: readonly string[], plugin?: string } = {}): Promise<Record<string, string>> {
  const owner = options.plugin ?? moduleOfContext(ctx)
  if (!owner) throw new Error('Texts are a module\'s own: call it on a module\'s context, or name the module')
  const site = await siteSettings(ctx)
  const languages = options.languages ?? [site.languages.default, ...site.languages.others.map(other => other.code)]
  return catalogueTextsIn(moduleCatalogue(owner), key, languages, site.languages.default, owner)
}
export type { Messages } from '../kernel/messages.ts'
// The data sources, and for a json field's check one source by name and what its settings refuse (a page's loops).
export { dataSourceParameterIssues, findDataSource, listDataSources, resolveDataSource } from '../features/data/server/sources.ts'
export { findVisitorRoute, visitorRouteList, type VisitorRoute } from '../kernel/modules/loader.ts'
// What other modules hand this one (decision 0012): `moduleContributions(name, key)`, checked by its `accepts` schema.
export { contributionIssues, moduleContributions } from '../kernel/modules/loader.ts'
export type { ContributionIssue, ModuleContribution } from '../kernel/modules/contributions.ts'
// Calls between modules (decision 0012 point 25, D8; experimental): `provides: defineModuleCalls(contract, handlers)` offers
// them, `callModule(ctx, module, contract, name, input)` calls one of a module it requires.
export { callModule } from '../kernel/modules/loader.ts'
export { defineModuleCalls, type ModuleCall, type ModuleCallHandler, type ModuleCaller, type ModuleProvides } from '../kernel/modules/calls.ts'
export type { AnswerType } from '../kernel/modules/answers.ts'
export { getModuleSettings } from '../modules/packages/packages/server/modules.ts'
// Whether the module has a capability now (decision 0011), to branch on an optional one an admin may leave off.
export { hasCapability } from '../modules/packages/packages/server/capabilities.ts'
// The module's own kv (decision 0013 point 14): `moduleKv(ctx)`, with `forAccount(id)` for an account's keys.
export { moduleKv } from '../modules/kv/kv/server/kv.ts'
// The module's own cache (decision 0007 point 3): `moduleCache(ctx)` in Redis, its values tagged with what they depend on,
// content tags cleared by SHADE when that content changes.
export { moduleCache, type CacheOptions, type CacheTag, type CacheValue, type ModuleCache } from '../modules/cache/cache/server/index.ts'
// The module's own private files (decision 0013 point 17): `moduleFiles(ctx)`, in Postgres, never served by SHADE.
export { moduleFiles, PLUGIN_FILE_MAX_BYTES } from '../modules/files/files/server/files.ts'
// Notifications (decision 0013 point 20): `notify(ctx, message, { key, at })` now or at a set time; `cancelNotification`.
export { cancelNotification, notify, type NotificationMessage } from '../modules/notify/notify/server/notify.ts'
// Notify's notification methods (decision 0002 point 9.6, batch C3), experimental until a second, different module uses them: the
// notification methods a module offers the signed-in account of its account route, and that account's own choice among them (their opt-in).
export { chooseNotificationMethods, notifyChoices, type NotificationMethodChoice } from '../modules/notify/notify/server/preferences.ts'
// Channels (decision 0013, batch FO6a), experimental until a second, different module uses them: a message to the team's
// chats (Slack, Discord, Matrix, a webhook) that an admin ticked this kind for, sent with the caller's change.
export { sendChannelMessage } from '../modules/channels/channels/server/channels.ts'
export type { ChannelMessage } from '../modules/channels/channels/shared/channels.ts'
// The module's jobs (decision 0007 point 8): `enqueueJob(ctx, name, data, { runAt, key })` in the change's transaction, run later on
// the worker as the module (manifest part `jobs`, capability `queue`); `cancelModuleJob(ctx, name, key)` takes one back.
export { cancelModuleJob, enqueueJob, type ModuleJob } from '../kernel/queue/module-jobs.ts'
// Thrown by a job's try to be tried again after `ms` without counting a try (work another try holds). Experimental.
export { QueueHandBack } from '../kernel/queue/consumer.ts'
// The module's data migrations (decision 0004 point 6.1; decision 0002 point 9.2), "background tasks" in the admin: the
// manifest part `dataMigrations`, each a `ModuleDataMigration` whose `run(ctx, input)` does one batch
// (`DataMigrationInput`) and answers where it got (`DataMigrationBatch`).
export type { DataMigration as ModuleDataMigration, DataMigrationBatch, DataMigrationInput } from '../kernel/upgrades/data-migrations.ts'
// One event bus (decision 0014, experimental while it is built): a module declares its events in the manifest part `emits`
// (`ModuleEventDeclaration`) and emits one with `emit(ctx, 'order.paid', subject, data)` in its change's transaction.
export { emit } from '../kernel/events/emit.ts'
export type { EventPayload, EventPayloads, EventPrincipal, EventSubject, ShadeEvent } from '../kernel/events/shared/events.ts'
export type { ModuleEventDeclaration } from '../kernel/events/manifest.ts'
// What it hears (decision 0014 point 5): the manifest part `on`, each entry a `ModuleEventListener` (or `{ handler, delivery }`,
// `ModuleSubscription`), run as the module with the event's full view.
// Each catalog event's data is typed (`EventPayloads`), so a handler reads `event.data` without a cast.
export type { ModuleEventHandlers, ModuleEventListener, ModuleSubscription } from '../kernel/events/module-subscriptions.ts'
// Realtime (decision 0002 point 9.1), its updates channel (decision 0014 point 11): `sendRealtimeUpdate(ctx,
// 'order:<id>')` in the change's transaction (it goes once that commits) or after it, for routes with `realtime`.
export { sendRealtimeUpdate } from '../modules/realtime/realtime/server/updates.ts'
// Its sockets channel, two-way connections with visitors (decision 0014 point 15): the manifest part `realtime: { sockets }`
// and `sendRealtimeMessage(ctx, topic, type, data)`.
export { findVisitorSocket, sendRealtimeMessage, type ModuleRealtime, type ModuleSocket, type SocketConnection, type SocketMessage, type SocketRequest } from '../modules/realtime/realtime/server/sockets.ts'
// The module's outgoing requests (decision 0011 point 13): `moduleFetch(ctx, url, init)`, only to what its `network`
// capability names, over https, never into the server's own network; the one way a module should call out.
export { moduleFetch, providerUrl, type ModuleFetchInit } from '../modules/packages/packages/server/network.ts'
export { OutboundFailure, type OutboundFailureReason } from '../kernel/outbound.ts'
// The OAuth2 client (decision 0002 point 9.9, batch C2; experimental): the manifest part `oauth` names the providers,
// an admin connects accounts, and the module calls the provider's API with `oauthFetch(ctx, provider, url, init)`;
// core keeps, refreshes, seals again and revokes the tokens.
export { oauthAccessToken, oauthAccounts, oauthFetch } from '../modules/packages/packages/server/oauth.ts'
export type { OAuthAccount, ModuleOAuthProvider } from '../modules/packages/packages/shared/index.ts'
// The client's programs (decision 0006 point 2): `callProgram(ctx, name, request)`, only to the services the module's `programs`
// capability names, through the host, never by address; the answer is a `Response`.
export { callProgram } from '../modules/programs/programs/server/calls.ts'
export type { ProgramRequest } from '../modules/programs/programs/shared/programs.ts'
export type { SaveCheck } from '../modules/content/entries/server/save-checks.ts'
// A json field's check (decision 0008): the manifest's `fieldChecks`, which decide a json field's value at every save and publish.
export type { FieldCheck, FieldCheckContext, FieldCheckResult, FieldChecks } from '../modules/content/entries/server/field-checks.ts'
// The text of a json field in search (decision 0008 point 12): the manifest's `searchText`.
export type { SearchText } from '../modules/search/search/server/search-text.ts'
export type { ChangeText, ValueChange, ValueChanges } from '../modules/content/entries/shared/diff.ts'
// Versions and the public reads of entries (decision 0012): a module's read models read its published versions.
export { getEntryVersion, getPublicEntry, listEntryVersions } from '../modules/content/entries/server/collections.ts'
/** The versions of an entry something waits to publish (decision 0012): what belongs to the entry beside its versions stays while one of them has it. */
export const versionsAwaitingPublish = handleFirst(awaitingPublish)
export type { KeptVersions } from '../modules/content/entries/server/waiting.ts'
// E4 (experimental): publishing several entries at once, all or nothing, and keeping a version only while it is the
// latest (decision 0008 point 18: read with the entry's row locked, in the transaction that keeps it).
export { publishMany, type PublishManyItem, type PublishManyOptions } from '../modules/content/entries/server/publish-many.ts'
export const lockLatestVersion = handleFirst(latestVersionLocked)
// A team member's entry limit (decision 0010 point 19) for one entry a module acts on for them (E4: scheduling, reviews).
export { assertMayChangeEntry } from '../modules/content/entries/server/index.ts'
export type { EntryVersion, PublishedEntry, PublishedSummary, PublishedSummaryPage } from '../modules/content/entries/shared/entries.ts'

/*
 * What a module needs to keep a website (decision 0012; the website module is the first): its part of the read API, the
 * paths registry, preview tokens, rebuilds, and its own uses of media.
 */
export type { ModuleRead, ModuleReadRequest, ModuleReadRoute } from '../modules/delivery/content-delivery/server/read-api.ts'
export { requestRebuild, type RebuildBurst, type RebuildTarget } from '../modules/delivery/content-delivery/server/rebuild.ts'
// After the site's builder reports a build `succeeded`: the caches in front of the site are purged (decision 0016 point 11.2).
export { purgeSiteCaches } from '../modules/delivery/content-delivery/server/purge-targets.ts'
// The one build-hook path (decision 0016): a module that keeps a site calls its build hook, lists the calls and takes
// its builder's report through core's delivery log of every build hook.
export { callBuildHook } from '../modules/packages/packages/server/build-hooks.ts'
export { listBuildHooks, reportBuildHooks, type BuildHookBurst, type BuildHookResult } from '../modules/delivery/content-delivery/server/build-hooks.ts'
export { createPreviewToken, readPreviewToken } from '../modules/content/preview/server/index.ts'
// Version-set previews (E4 point 4; experimental): the manifest's `previewSets`, a link of one of the module's sets,
// its share links, and revoking one (its maker, or the module in its own context after its own manage check).
export { createSetPreview, listSetPreviewShares, revokePreviewShare } from '../modules/delivery/content-delivery/server/previews.ts'
export type { PreviewSet, PreviewSetItem, PreviewSets } from '../modules/delivery/content-delivery/server/preview-sets.ts'
// A module's preview link at a frontend's preview route (C14), experimental until a second module uses it.
export { previewLinkFor } from '../modules/delivery/content-delivery/server/previews.ts'
export type { PreviewTokenClaims } from '../kernel/ports.ts'
export { languagesOf, pathOf, publicAddresses, type AddressMove, type AddressSource, type ItemPaths, type PublishedAddress, type PublishedLanguages } from '../modules/content/paths/server/index.ts'
export type { ModuleMediaUse, ModuleMediaUsers } from '../modules/media/media/server/manifest.ts'
/**
 * A build hook an admin entered: as the admin shows it (masked), the mask sent back recognised, and what a failed build
 * says when it answered with a redirect, which is never followed (where it points, scheme and host only, and that the
 * address needs updating; the admin shows it in Dutch too).
 */
/**
 * Media as the read API gives it, by id, in a language (`undefined`: the default one) the caller checked is public.
 * Permission `media.read`. Items that don't exist are left out.
 */
export async function getPublicMediaById(ctx: ServiceContext, ids: readonly string[], locale?: string): Promise<Record<string, PublishedMedia>> {
  assertCan(ctx.actor, 'media.read')
  return publicMediaById(ctx, [...new Set(ids)].slice(0, 500), locale)
}
/**
 * Records an error of the module's own in the error log (decision 0018), as `package:<name>`, without throwing it: what
 * went wrong inside a check the module runs (the website's accessibility check that stopped before the end), where the
 * caller gets a refusal of its own. `scope` names where (at most 100 characters). `level: 'warning'` (decision 0018
 * point 11.6) for something that went wrong while the work around it went on (a courtesy message that could not go
 * out): listed and counted, never the `new-error` alert, never the module's health; `error` when left out. Only from the
 * module's own code, with the context SHADE gave it. Never throws; the error log keeps nothing of the browser's.
 */
export async function reportError(ctx: ServiceContext, error: unknown, scope?: string, options: { level?: ErrorLevel } = {}): Promise<void> {
  const plugin = requireModuleOfContext(ctx, 'reportError')
  await recordError(ctx, { source: `package:${plugin}`, plugin, scope: scope?.slice(0, 100) ?? null, error, level: options.level === 'warning' ? 'warning' : 'error' })
}
export { findEntryLinks, findMediaReferences } from '../modules/content/fields/references.ts'
export { isAvailable } from '../kernel/modules/switch.ts'

// Capabilities with a provider in core's modules (decision 0013).
export { sendEmail, sendEmailInLanguages } from '../modules/email/email/server/email.ts'
export const languageGroups = handleFirst(emailLanguageGroups)
export type { SendEmailResult } from '../modules/email/email/shared/email.ts'
// A module's emails an admin may edit (decision 0013 point 25, batch C8): declared in the manifest's `emailTemplates`, written with `composeModuleEmail`. Experimental.
export { composeModuleEmail } from '../modules/email/email/server/templates.ts'
export type { ModuleEmailTemplate } from '../modules/email/email/server/manifest.ts'
// Bulk mail rules (decision 0013 point 24, batch C4): lists with double opt-in, one-click unsubscribe, suppression per list. Experimental.
export { confirmBulkSubscription, importBulkSubscribers, requestBulkSubscription, sendBulkEmail, unsubscribeBulk } from '../modules/business/mailing-lists/server/subscriptions.ts'
export type { BulkSubscriptionRef, ImportBulkSubscribersInput, ImportBulkSubscribersResult, RequestBulkSubscriptionInput, RequestBulkSubscriptionResult, SendBulkEmailInput, SendBulkEmailResult, UnsubscribeBulkInput } from '../modules/business/mailing-lists/shared/mailing-lists.ts'
// A file sent with an email (an invoice): its bytes as an attachment's base64 `content`.
export { attachmentContent, type EmailAttachment } from '../modules/email/email/shared/email.ts'
// Time rules (decision 0002 point 21.4), experimental until a second, different module uses them: the module's named
// rules for when something is open, in the site's time zone.
export { deleteTimeRules, ensureTimeRules, findTimeRules, saveTimeRules, SaveTimeRulesInput, type TimeRulesRecord } from '../modules/business/time-rules/server/index.ts'
export { addDays, localParts, zonedInstant } from '../kernel/time.ts'
// CSV with the spreadsheet-formula guard, as SHADE's own exports and imports write and read it (experimental).
export { csvCell, CsvSyntaxError, parseCsv } from '../kernel/csv.ts'
// Settling a delivery's try, only while the row is still in the claim the try made (experimental; state machines audit S2).
export { settleDelivery, type DeliveryTable } from '../kernel/deliveries.ts'
// Absolute addresses for emails, payment redirects and scripts: an account API route's, and a site page's in a language (experimental).
export { siteUrl, accountApiUrl } from '../modules/content/paths/server/index.ts'
