import { and, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, like, lte, or, sql, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import { moduleActor, type Actor, type Via } from '../../../kernel/actor.ts'
import type { Paginated } from '../../../kernel/common.ts'
import { inTransaction, withDb, type ServiceContext } from '../../../kernel/context.ts'
import { defineEvent, emitEvent, outsideEvents, recordAudit } from '../../../kernel/events/index.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { notFound, parseInput, refusedAction, refusedModule, refusedReason } from '../../../kernel/errors.ts'
import { assertCan, assertSignedIn } from '../../../kernel/permissions.ts'
import { likePattern, normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { SHADE_VERSION } from '../../../kernel/version.ts'
import { recordRefusal } from '../../audit/server/index.ts'
import { ErrorListQuery, ModulePartErrorInput, ResolveErrorInput, SiteErrorInput, type AdminPartKind, type ErrorGroup, type ErrorAuthor, type ErrorLevel, type ErrorSource } from '../shared/errors.ts'
// What this part keeps for how long (retention, privacy).
import './kept-data.ts'
import { reportOutside } from './forwarding.ts'
import { errorLog, errorLogHours, permissionRefusals, moduleRefusals } from './errors.sql.ts'
import { cleanPath, describeError, fingerprint, MAX_MESSAGE, MAX_STACK, scrub } from './fingerprint.ts'
import { log } from '../../../kernel/log.ts'
import { currentRequestId } from '../../../kernel/log-context.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * The error log (decision 0018). The API, the hook runner, the jobs, the module loader and the sandbox report what
 * fails with `recordError`; sites report their browsers' errors through `reportSiteError`. Errors are grouped by
 * fingerprint, with a count per hour and one sample, and never hold a request's body, headers, cookies or IP address.
 * Admins read them on the Errors screen (`errors.read`) and resolve them (`errors.manage`); a resolved group opens
 * again when its error happens again.
 */

/** What a capture point reports. */
export interface ErrorReport {
  source: ErrorSource
  /**
   * `warning` for something that went wrong while the work around it went on (decision 0018 point 2): listed and
   * counted, never the `new-error` alert, never a module's health. `error` when left out.
   */
  level?: ErrorLevel
  /** Whatever was thrown: an Error, or anything else. */
  error: unknown
  /** The module whose code failed. */
  plugin?: string | null
  /** The switchable module whose schedule or queued job failed: counted for its health (decision 0003 point 20.6). */
  feature?: string | null
  /** The hook or job it came from. */
  scope?: string | null
  /** The request it happened in, if any: its id, method and path (the query string is dropped). */
  request?: { id?: string | null, method?: string | null, path?: string | null }
  /**
   * `browser` when a browser wrote the error (`reportSiteError`, `reportModulePartError`): its text is never quoted in
   * an alert or an email. SHADE's own capture points leave it out (`server`).
   */
  reported?: ErrorAuthor
  /**
   * Keeps the report in groups of its own: part of the fingerprint. A module's admin part reported from a browser
   * (`admin-part widget notes`), so it never lands in, overwrites or reopens a group the module's server code made.
   */
  group?: string
  /** The site build a site's report came from (`SiteErrorInput.release`); not part of the fingerprint. */
  release?: string | null
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const hourOf = (date: Date) => new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS)
/** Days the screen's count over time shows. */
const DAYS_SHOWN = 14

/** At most this many new groups of site errors per hour; later different ones are counted in one overflow group. */
export const SITE_GROUPS_PER_HOUR = 100

/** What the log keeps of a report: the scrubbed sample, the columns and the group's fingerprint. */
function prepare(report: ErrorReport, now: Date) {
  const described = describeError(report.error)
  const sample = {
    name: scrub(described.name, 100) || 'Error',
    message: scrub(described.message, MAX_MESSAGE),
    stack: described.stack ? scrub(described.stack, MAX_STACK) : null
  }
  const plugin = report.plugin ?? null
  return {
    print: fingerprint({ source: report.source, plugin, feature: report.feature ?? null, ...sample, group: report.group, level: report.level ?? 'error' }),
    values: {
      source: report.source,
      level: report.level ?? 'error',
      module: plugin,
      feature: report.feature ?? null,
      scope: report.scope ? report.scope.slice(0, 200) : null,
      reported: report.reported ?? 'server',
      ...sample,
      // The request in the report, else the one running (a queued job runs under the id of the request that queued it).
      requestId: (report.request?.id || (report.reported === 'browser' ? undefined : currentRequestId()))?.slice(0, 100) ?? null,
      method: report.request?.method ? report.request.method.slice(0, 10).toUpperCase() : null,
      path: report.request?.path ? cleanPath(report.request.path) : null,
      version: SHADE_VERSION,
      release: report.release ?? null,
      lastSeenAt: now
    }
  }
}

/**
 * Stores one error: a new group, or one more of an existing group with its sample replaced by this one. A resolved
 * group opens again. With it, the event `errors.error.reported` (decision 0014), heard immediately only: a module's
 * `on` hears it after the commit, never waited for. No permission check: core's
 * capture points call it, never a request. Not audited: the log is its own record. Never throws (an error log that
 * fails must not turn a failure into another one): what goes wrong is written to the console, and null comes back.
 * A permission refusal of a module acting as itself (its job or subscription failed on it) is counted for that module too
 * and audited once an hour (`recordPermissionRefusal`, decision 0011).
 */
// An error was recorded (decision 0014 point 6): heard immediately only, so a subscriber that fails can't feed itself
// through the error log. Its data is `{ group, occurrence }`: the group with its latest sample, already scrubbed, and
// whether it is `new`, `reopened` (it was resolved) or a `repeat`; never sent to webhooks, never heard by untrusted
// modules. A group with `reported: 'browser'` holds the browser's text, or an attacker's: a forwarder sends it as such,
// and never quotes it in a message to people.
declare module '../../../kernel/events/shared' {
  interface EventPayloads {
    /** The group with its latest sample, already scrubbed, and whether it is new, reopened or a repeat. */
    'errors.error.reported': { group: ErrorGroup, occurrence: 'new' | 'reopened' | 'repeat' }
  }
}

defineEvent({
  name: 'errors.error.reported',
  source: 'errors',
  description: 'An error was recorded in the error log',
  immediateOnly: true
})

export async function recordError(ctx: ServiceContext, report: ErrorReport, now = new Date()): Promise<ErrorGroup | null> {
  const refused = refusedModule(report.error)
  if (refused) await recordPermissionRefusal(ctx, { kind: 'package', plugin: refused, action: refusedAction(report.error) ?? '', reason: refusedReason(report.error), via: ctx.via }, now)
  let recorded: { group: ErrorGroup, occurrence: 'new' | 'reopened' | 'repeat' }
  try {
    const { print, values } = prepare(report, now)
    recorded = await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      const [before] = await tx.select({ id: errorLog.id, resolvedAt: errorLog.resolvedAt }).from(errorLog).where(eq(errorLog.fingerprint, print)).for('update')
      const [row] = before
        ? await tx.update(errorLog)
            .set({ ...values, count: sql`${errorLog.count} + 1`, resolvedAt: null, ...(before.resolvedAt ? { reopenedAt: now } : {}) })
            .where(eq(errorLog.id, before.id))
            .returning()
        // Two processes may meet the same new error at once: the second one counts it.
        : await tx.insert(errorLog).values({ fingerprint: print, ...values, firstSeenAt: now })
            .onConflictDoUpdate({ target: errorLog.fingerprint, set: { ...values, count: sql`${errorLog.count} + 1` } })
            .returning()
      await tx.insert(errorLogHours).values({ groupId: row!.id, hour: hourOf(now), count: 1 })
        .onConflictDoUpdate({ target: [errorLogHours.groupId, errorLogHours.hour], set: { count: sql`${errorLogHours.count} + 1` } })
      const occurrence = !before ? 'new' as const : before.resolvedAt ? 'reopened' as const : 'repeat' as const
      const group = toGroup(row!, (await dailyCounts(tx, [row!.id], now)).get(row!.id))
      // A chain of its own: an error met deep in a chain of events is still recorded.
      await outsideEvents(() => emitEvent(withDb(ctx, tx), 'errors.error.reported', { type: 'error', id: group.id }, { group, occurrence }))
      return { group, occurrence }
    })
  } catch (error) {
    log.error('could not record an error', { error })
    return null
  }
  const { group } = recorded
  // Then out of the instance, if the operator or a forwarding module says so (decision 0018 point 11.5); never waited for.
  reportOutside(ctx, group, recorded.occurrence)
  return group
}

/**
 * A site's browser error (`POST /api/v1/account/errors`): validated, then stored as `source: 'site'` with the page's
 * path only. The route checks the site's origin, the size and the rate. A report of a group the log already has is
 * always counted on it; past SITE_GROUPS_PER_HOUR new site groups in an hour, a report that would start another group
 * is counted in one overflow group instead, so nobody fills the log with made-up errors.
 */
export async function reportSiteError(ctx: ServiceContext, input: z.input<typeof SiteErrorInput>, now = new Date()): Promise<void> {
  const report = parseInput(SiteErrorInput, input)
  const error = { name: report.name || 'Error', message: report.message, stack: report.stack }
  const site: ErrorReport = { source: 'site', error, request: { path: report.path }, reported: 'browser', release: report.release ?? null }
  const [known] = await db(ctx).select({ id: errorLog.id }).from(errorLog).where(eq(errorLog.fingerprint, prepare(site, now).print))
  if (!known) {
    const [recent] = await db(ctx).select({ value: count() }).from(errorLog)
      .where(and(eq(errorLog.source, 'site'), gte(errorLog.firstSeenAt, new Date(now.getTime() - HOUR_MS))))
    if ((recent?.value ?? 0) >= SITE_GROUPS_PER_HOUR) {
      const overflow = { name: 'SiteErrorOverflow', message: `More than ${SITE_GROUPS_PER_HOUR} different site errors in an hour: later ones are counted here` }
      await recordError(ctx, { ...site, error: overflow }, now)
      return
    }
  }
  await recordError(ctx, site, now)
}

/** At most this many new groups of module parts' errors from the admin per hour; later different ones share one group. */
export const PLUGIN_PART_GROUPS_PER_HOUR = 50

/**
 * A module's dashboard widget, entry panel or settings section that failed in a signed-in editor's browser
 * (`POST /api/errors/module-parts`, decision 0018): the admin's error boundary caught it and the rest of the screen
 * went on. Stored as `source: 'package:<name>'`, with the module, the part as its scope (`widget notes`) and the
 * admin's path only; who was signed in is not kept (the log holds no personal data). Its text is the browser's, or
 * whatever an editor sends: stored as `reported: 'browser'`, so no alert or email quotes it (decision 0018), and in
 * groups of its own (the part is in the fingerprint), so it never lands in, overwrites or reopens a group the module's
 * server code made. Any signed-in editor may report (the part was shown to them); a module acting as itself may not.
 * `knownPart` says whether an installed module that is on has that part: anything else is NOT_FOUND, so nobody fills
 * the log under made-up module names, or the parts of a module no admin shows. A report of a group the log already
 * has (the same part's) is always counted; past PLUGIN_PART_GROUPS_PER_HOUR new ones in an hour, the others are
 * counted in one overflow group, as site errors are. The route checks the origin, the size and the rate per account.
 */
export async function reportModulePartError(
  ctx: ServiceContext,
  input: z.input<typeof ModulePartErrorInput>,
  knownPart: (plugin: string, part: AdminPartKind, id: string) => boolean,
  now = new Date()
): Promise<void> {
  assertSignedIn(ctx.actor)
  const report = parseInput(ModulePartErrorInput, input)
  if (!knownPart(report.plugin, report.part, report.id)) throw notFound({ key: 'errors.errors.noSuchPart' }, 'No such part of an installed plugin')
  const source = `package:${report.plugin}` as const
  const scope = `${report.part} ${report.id}`
  const part: ErrorReport = {
    source,
    plugin: report.plugin,
    scope,
    error: { name: report.name || 'Error', message: report.message, stack: report.stack },
    request: { path: report.path },
    reported: 'browser',
    group: `admin-part ${scope}`
  }
  const [known] = await db(ctx).select({ id: errorLog.id }).from(errorLog)
    .where(and(eq(errorLog.fingerprint, prepare(part, now).print), eq(errorLog.reported, 'browser'), eq(errorLog.scope, scope)))
  if (!known) {
    const [recent] = await db(ctx).select({ value: count() }).from(errorLog)
      .where(and(eq(errorLog.reported, 'browser'), like(errorLog.source, 'package:%'), gte(errorLog.firstSeenAt, new Date(now.getTime() - HOUR_MS))))
    if ((recent?.value ?? 0) >= PLUGIN_PART_GROUPS_PER_HOUR) {
      const overflow = { name: 'ModulePartErrorOverflow', message: `More than ${PLUGIN_PART_GROUPS_PER_HOUR} different errors of plugins' admin parts in an hour: later ones are counted here` }
      await recordError(ctx, { source: 'api', scope: 'module-parts overflow', error: overflow }, now)
      return
    }
  }
  await recordError(ctx, part, now)
}

/**
 * One permission refusal to record (`recordPermissionRefusal`): an account's (`permission`), or a module's acting as
 * itself (`plugin`, decision 0011), with the action refused and why when known.
 */
export type PermissionRefusal = {
  /** The action refused: `settings.update`, `capability.network`, `module.off`. */
  action: string
  /** `decide()`'s reason (`switched-off`, `ceiling`, `not-granted`, `condition`) or a capability check's words. */
  reason?: string | null
  /** Through which channel the refused call came; `api` when the caller doesn't know (the sandbox's bridge). */
  via?: Via
} & ({ kind: 'permission', actor: Actor } | { kind: 'package', plugin: string })

/**
 * Records one permission refusal (plan F2, decision 0018 point 6): counted per account or module per hour for the
 * surge rules (`permission-refusals`, `module-refusals`), and the first of the hour also written to the audit log as
 * `refusal.permission` or `refusal.package`, with the action and reason in `meta`. The hour's count is the marker, so a
 * flood of refusals is one entry while the count keeps the exact number. Called where a refusal is answered (the API's
 * error handler, MCP) or made (the module manager's checks, the sandbox's bridge). Never throws and never changes the
 * answer: the refusal stands when it cannot be recorded, and the kernel's log says why.
 */
export async function recordPermissionRefusal(ctx: DataContext, refusal: PermissionRefusal, now = new Date()): Promise<void> {
  const action = refusal.action.slice(0, 200)
  const reason = refusal.reason ? refusal.reason.slice(0, 200) : undefined
  let first: boolean
  try {
    first = refusal.kind === 'permission' ? await countForAccount(db(ctx), refusal.actor, action, now) : await countForModule(db(ctx), refusal.plugin, action, now)
  } catch (error) {
    log.error(`could not count a ${refusal.kind} refusal`, { error })
    return
  }
  if (!first) return
  const why = reason ? `: ${reason}` : ''
  await recordRefusal({ db: db(ctx) }, refusal.kind === 'permission'
    ? { kind: 'permission', subject: refusal.actor.id, action: 'refusal.permission', targetType: 'action', targetId: action, summary: `Refused "${action}"${why}`, ...(reason ? { reason } : {}), meta: { action }, via: refusal.via ?? 'api', actor: refusal.actor, windowMs: null }
    : { kind: 'package', subject: refusal.plugin, action: 'refusal.package', targetType: 'package', targetId: refusal.plugin, summary: `Refused the ${refusal.plugin} plugin "${action}"${why}`, ...(reason ? { reason } : {}), meta: { action }, via: refusal.via ?? 'api', actor: moduleActor(refusal.plugin), windowMs: null })
}

/** One more refusal of the account this hour; true for the hour's first. Nothing for an id that is no account. */
async function countForAccount(db: DbOrTx, actor: Pick<Actor, 'id'>, action: string, now: Date): Promise<boolean> {
  const id = normalizeUuid(actor.id)
  if (!id) return false
  const [row] = await db.insert(permissionRefusals).values({ actorId: id, hour: hourOf(now), count: 1, lastAction: action, lastAt: now })
    .onConflictDoUpdate({ target: [permissionRefusals.actorId, permissionRefusals.hour], set: { count: sql`${permissionRefusals.count} + 1`, lastAction: action, lastAt: now } })
    .returning({ count: permissionRefusals.count })
  return row?.count === 1
}

/** One more refusal of the module this hour; true for the hour's first. */
async function countForModule(db: DbOrTx, plugin: string, action: string, now: Date): Promise<boolean> {
  if (!plugin) return false
  const [row] = await db.insert(moduleRefusals).values({ module: plugin.slice(0, 100), hour: hourOf(now), count: 1, lastAction: action, lastAt: now })
    .onConflictDoUpdate({ target: [moduleRefusals.module, moduleRefusals.hour], set: { count: sql`${moduleRefusals.count} + 1`, lastAction: action, lastAt: now } })
    .returning({ count: moduleRefusals.count })
  return row?.count === 1
}

/** At most this many surges are read at once: an alert lists ten lines. */
const MAX_SURGES = 10

/**
 * The accounts refused at least `atLeast` actions in the hour of `now`, with a refusal after `since`, most first (at
 * most ten), with the last action refused: for the team's surge rule (`permission-refusals`).
 */
export async function permissionRefusalSurges(ctx: DataContext, since: Date, now: Date, atLeast: number): Promise<{ actorId: string, count: number, lastAction: string }[]> {
  return db(ctx).select({ actorId: permissionRefusals.actorId, count: permissionRefusals.count, lastAction: permissionRefusals.lastAction })
    .from(permissionRefusals)
    .where(and(eq(permissionRefusals.hour, hourOf(now)), gte(permissionRefusals.count, atLeast), gt(permissionRefusals.lastAt, since)))
    .orderBy(desc(permissionRefusals.count)).limit(MAX_SURGES)
}

/**
 * The modules acting as themselves refused at least `atLeast` actions in the hour of `now`, as
 * `permissionRefusalSurges`: for the module manager's surge rule (`module-refusals`).
 */
export async function moduleRefusalSurges(ctx: DataContext, since: Date, now: Date, atLeast: number): Promise<{ plugin: string, count: number, lastAction: string }[]> {
  return db(ctx).select({ plugin: moduleRefusals.module, count: moduleRefusals.count, lastAction: moduleRefusals.lastAction })
    .from(moduleRefusals)
    .where(and(eq(moduleRefusals.hour, hourOf(now)), gte(moduleRefusals.count, atLeast), gt(moduleRefusals.lastAt, since)))
    .orderBy(desc(moduleRefusals.count)).limit(MAX_SURGES)
}

/**
 * How many errors SHADE's own capture points recorded for `plugin` in this hour and the hour before (the error log
 * counts per hour): its routes, hooks, schedules, processes and sandbox. What browsers reported is left out, since
 * anyone can send it. For the module's measured health (decision 0013 point 19); every caller checks first. `level`
 * `warning` counts its warnings instead, which the health shows apart and never as a problem (decision 0018 point 2).
 */
export async function moduleErrorCount(ctx: DataContext, plugin: string, now = new Date(), level: ErrorLevel = 'error'): Promise<number> {
  const [row] = await db(ctx).select({ value: sql<number>`coalesce(sum(${errorLogHours.count}), 0)`.mapWith(Number) })
    .from(errorLogHours)
    .innerJoin(errorLog, eq(errorLog.id, errorLogHours.groupId))
    .where(and(eq(errorLog.module, plugin), eq(errorLog.level, level), eq(errorLog.reported, 'server'), gte(errorLogHours.hour, new Date(hourOf(now).getTime() - HOUR_MS))))
  return row?.value ?? 0
}

/**
 * The errors SHADE recorded for core's schedules and queued jobs (`ErrorReport.feature`, the part they came from), per
 * part and hour, from the hour of `from` on (the log counts per hour): for the modules' measured health, the kernel's
 * fault boundary (decision 0003 point 20.6, through the port set in `module-health.ts`), as `moduleErrorCount` is a
 * module's. One query for every part; browsers' reports and warnings are left out.
 */
export async function partErrorHours(db: DbOrTx, from: Date): Promise<{ part: string, hour: Date, count: number }[]> {
  const rows = await db.select({ feature: errorLog.feature, hour: errorLogHours.hour, count: sql<number>`sum(${errorLogHours.count})`.mapWith(Number) })
    .from(errorLogHours)
    .innerJoin(errorLog, eq(errorLog.id, errorLogHours.groupId))
    .where(and(isNotNull(errorLog.feature), eq(errorLog.level, 'error'), eq(errorLog.reported, 'server'), gte(errorLogHours.hour, hourOf(from))))
    .groupBy(errorLog.feature, errorLogHours.hour)
  return rows.flatMap(row => (row.feature ? [{ part: row.feature, hour: row.hour, count: row.count }] : []))
}

/** Occurrences per group per day for the last DAYS_SHOWN days (UTC), oldest first. */
async function dailyCounts(db: DbOrTx, ids: readonly string[], now: Date): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>()
  if (!ids.length) return out
  const today = Math.floor(now.getTime() / DAY_MS)
  const start = new Date((today - DAYS_SHOWN + 1) * DAY_MS)
  const rows = await db.select({ groupId: errorLogHours.groupId, hour: errorLogHours.hour, count: errorLogHours.count }).from(errorLogHours)
    .where(and(inArray(errorLogHours.groupId, [...ids]), gte(errorLogHours.hour, start)))
  for (const row of rows) {
    const days = out.get(row.groupId) ?? Array.from({ length: DAYS_SHOWN }, () => 0)
    const index = Math.floor(row.hour.getTime() / DAY_MS) - (today - DAYS_SHOWN + 1)
    if (index >= 0 && index < DAYS_SHOWN) days[index]! += row.count
    out.set(row.groupId, days)
  }
  return out
}

function toGroup(row: typeof errorLog.$inferSelect, daily?: number[]): ErrorGroup {
  return {
    id: row.id,
    source: row.source as ErrorSource,
    level: row.level === 'warning' ? 'warning' : 'error',
    plugin: row.module,
    scope: row.scope,
    reported: row.reported === 'browser' ? 'browser' : 'server',
    name: row.name,
    message: row.message,
    stack: row.stack,
    requestId: row.requestId,
    method: row.method,
    path: row.path,
    version: row.version,
    release: row.release,
    count: row.count,
    firstSeenAt: toIso(row.firstSeenAt),
    lastSeenAt: toIso(row.lastSeenAt),
    resolvedAt: row.resolvedAt ? toIso(row.resolvedAt) : null,
    reopenedAt: row.reopenedAt ? toIso(row.reopenedAt) : null,
    daily: daily ?? Array.from({ length: DAYS_SHOWN }, () => 0)
  }
}

/**
 * The error groups, last seen first: open ones (the default), resolved ones, or all; by source; by level (`error` or
 * `warning`, both when left out); `search` matches the name and the message. Permission `errors.read` (admins only).
 */
export async function listErrors(ctx: ServiceContext, query: z.input<typeof ErrorListQuery>, now = new Date()): Promise<Paginated<ErrorGroup>> {
  assertCan(ctx.actor, 'errors.read')
  const parsed = parseInput(ErrorListQuery, query)
  const filters: SQL[] = []
  if (parsed.status === 'open') filters.push(isNull(errorLog.resolvedAt))
  if (parsed.status === 'resolved') filters.push(isNotNull(errorLog.resolvedAt))
  if (parsed.source) filters.push(eq(errorLog.source, parsed.source))
  if (parsed.level) filters.push(eq(errorLog.level, parsed.level))
  if (parsed.search) filters.push(or(ilike(errorLog.name, likePattern(parsed.search)), ilike(errorLog.message, likePattern(parsed.search)))!)
  const where = filters.length ? and(...filters) : undefined
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    db(ctx).select().from(errorLog).where(where).orderBy(desc(errorLog.lastSeenAt), desc(errorLog.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(errorLog).where(where)
  ])
  const daily = await dailyCounts(db(ctx), rows.map(row => row.id), now)
  return { items: rows.map(row => toGroup(row, daily.get(row.id))), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Resolves an error group, or opens it again. Permission `errors.manage` (admins only, never a custom role or a read
 * token). NOT_FOUND for an unknown id. Audit `errors.resolve` or `errors.reopen`. A resolve with `seenAt` (the
 * `lastSeenAt` the admin saw) leaves a group that happened again since then open, and answers it as it is, unaudited:
 * the new occurrence is not hidden.
 */
export async function setErrorResolved(ctx: ServiceContext, id: string, input: z.input<typeof ResolveErrorInput>, now = new Date()): Promise<ErrorGroup> {
  assertCan(ctx.actor, 'errors.manage')
  const { resolved, seenAt } = parseInput(ResolveErrorInput, input)
  const key = normalizeUuid(id)
  const row = await inTransaction(ctx, async (txCtx) => {
    const tx = db(txCtx)
    const seen = resolved && seenAt ? lte(errorLog.lastSeenAt, new Date(seenAt)) : undefined
    const [updated] = key
      ? await tx.update(errorLog).set({ resolvedAt: resolved ? now : null }).where(and(eq(errorLog.id, key), seen)).returning()
      : []
    if (!updated && key && seen) {
      const [current] = await tx.select().from(errorLog).where(eq(errorLog.id, key))
      if (current) return current
    }
    if (!updated) throw notFound({ key: 'errors.errors.notFound' }, 'Error not found')
    await recordAudit(txCtx, ctx, {
      action: resolved ? 'errors.resolve' : 'errors.reopen',
      targetType: 'error',
      targetId: updated.id,
      summary: `${resolved ? 'Resolved' : 'Reopened'} the error ${updated.name}: ${updated.message.slice(0, 120)}`,
      meta: { source: updated.source, count: updated.count }
    })
    return updated
  })
  return toGroup(row, (await dailyCounts(db(ctx), [row.id], now)).get(row.id))
}

/** How many error groups were first seen since `since` (`error_log_first_seen_at_idx`), for the metrics (decision 0018 point 11.4). */
export async function countErrorGroupsOpenedSince(ctx: DataContext, since: Date): Promise<number> {
  const [row] = await db(ctx).select({ value: count() }).from(errorLog).where(gte(errorLog.firstSeenAt, since))
  return row?.value ?? 0
}
