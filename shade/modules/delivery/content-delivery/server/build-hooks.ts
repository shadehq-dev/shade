import { and, count, desc, eq, inArray, isNull, lt, lte, ne, notInArray, type SQL } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import { moduleOfContext, type ServiceContext, withDb, inTransaction } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { settleDelivery, sweepDeliveries } from '../../../../kernel/deliveries.ts'
import { ListQuery, type Paginated } from '../../../../kernel/common.ts'
import { forbidden, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { pageOf, toIso, toIsoOrNull } from '../../../../kernel/service-helpers.ts'
import { registerCoreSchedule } from '../../../../kernel/schedules/registry.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { ReportBuildHookInput, type BuildHookDelivery, type BuildHookStatus } from '../shared/build-hooks.ts'
import { buildHookDeliveries } from './build-hooks.sql.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The one build-hook path (decision 0016): every call of a build hook, a frontend's (`rebuildFrontends`) or a module's
 * that keeps a site (the website module's, through `callBuildHook`), is a row in one delivery log, on the kernel's
 * delivery machine (`settleDelivery`, `sweepDeliveries`): `pending` while the call is under way, then `sent` or
 * `failed`, written only while the row is still `pending`, so a late answer never overwrites the sweep's `failed`. The
 * builder's report (`build.report`) is kept on the calls made before its build started.
 */

/**
 * The statuses a call may move to, with the statuses it may move from. Every write of `status` is a conditional update
 * on these sources. The builder's report does not change `status`; it is accepted from `pending` too (`REPORTABLE`),
 * because a fast builder may report before the call's answer is written.
 */
const BUILD_HOOK_TRANSITIONS = {
  sent: ['pending'],
  failed: ['pending']
} as const satisfies Partial<Record<BuildHookStatus, readonly BuildHookStatus[]>>

/** The statuses a call may be in to be given the builder's report. */
const REPORTABLE: readonly BuildHookStatus[] = ['pending', 'sent']

/**
 * A call takes at most 10 seconds; one still `pending` a minute after it started was cut off (SHADE stopped during the
 * call). The sweep settles it as failed, so the admin stops waiting for it.
 */
const INTERRUPTED_AFTER_MS = 60_000
export const INTERRUPTED_ERROR = 'Interrupted: SHADE stopped during the webhook call'

/** Whose build hook: a frontend's, or a module's. */
type BuildHookOwner = { frontendId: string } | { module: string }

/** How a call of a build hook went: the answer's status only, never the other side's text. */
export interface BuildHookResult {
  ok: boolean
  status: number | null
  /** Why it failed, in SHADE's words; null when it worked. */
  error: string | null
}

/** A rebuild's burst, as the rebuild trigger gives it: the reasons gathered, and the first editor who asked. */
export interface BuildHookBurst {
  reasons: readonly string[]
  requestedById: string | null
}

function ownedBy(owner: BuildHookOwner): SQL {
  return 'frontendId' in owner ? eq(buildHookDeliveries.frontendId, owner.frontendId) : eq(buildHookDeliveries.module, owner.module)
}

/**
 * Calls a build hook through `call` (which never throws: the caller's way out, `postWebhook` for a frontend or
 * `moduleFetch` for a module) and keeps the call in the log: a `pending` row with the burst's reasons first, then `sent`
 * with the answer's status or `failed` with SHADE's own words, only while the row is still `pending`.
 */
export async function deliverBuildHook(ctx: DataContext, owner: BuildHookOwner, burst: BuildHookBurst, call: () => Promise<BuildHookResult>): Promise<BuildHookResult> {
  const [row] = await db(ctx).insert(buildHookDeliveries)
    .values({ ...('frontendId' in owner ? { frontendId: owner.frontendId } : { module: owner.module }), reasons: [...burst.reasons], requestedById: burst.requestedById })
    .returning({ id: buildHookDeliveries.id })
  const result = await call()
  const status = result.ok ? 'sent' : 'failed'
  await settleDelivery(db(ctx), buildHookDeliveries, eq(buildHookDeliveries.id, row!.id),
    { status, error: result.ok ? null : result.error, responseStatus: result.status, finishedAt: new Date() },
    { status: BUILD_HOOK_TRANSITIONS[status] })
  return result
}

/**
 * The sweep (a core schedule, every minute): a call still `pending` after its time was cut off (SHADE stopped during
 * it, nothing will ever settle it). It becomes `failed`, saying so. Returns how many.
 */
export async function sweepBuildHookDeliveries(db: DbOrTx, now = new Date()): Promise<number> {
  return sweepDeliveries(db, buildHookDeliveries, lt(buildHookDeliveries.createdAt, new Date(now.getTime() - INTERRUPTED_AFTER_MS)),
    { status: 'failed', error: INTERRUPTED_ERROR, finishedAt: now }, BUILD_HOOK_TRANSITIONS.failed)
}

registerCoreSchedule({
  name: 'content-delivery.build-hooks.sweep',
  intervalMs: 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await sweepBuildHookDeliveries(db(ctx))
  }
})

/**
 * The builder's report: every call of `owner` made before `startedAt` (default now), pending or sent and not reported
 * yet, gets the outcome; reports never overwrite an earlier one. The ids of the calls it settled.
 */
export async function settleBuildReport(db: DbOrTx, owner: BuildHookOwner, report: { ok: boolean, error: string | null, startedAt?: Date }): Promise<string[]> {
  const rows = await db.update(buildHookDeliveries)
    .set({ buildStatus: report.ok ? 'succeeded' : 'failed', buildError: report.ok ? null : report.error, builtAt: new Date() })
    .where(and(ownedBy(owner), inArray(buildHookDeliveries.status, [...REPORTABLE]), isNull(buildHookDeliveries.buildStatus), lte(buildHookDeliveries.createdAt, report.startedAt ?? new Date())))
    .returning({ id: buildHookDeliveries.id })
  return rows.map(row => row.id)
}

function deliveryOf(row: typeof buildHookDeliveries.$inferSelect): BuildHookDelivery {
  return {
    id: row.id,
    status: row.status,
    reasons: row.reasons,
    responseStatus: row.responseStatus,
    error: row.error,
    requestedById: row.requestedById,
    createdAt: toIso(row.createdAt),
    finishedAt: toIsoOrNull(row.finishedAt),
    buildStatus: row.buildStatus ?? null,
    buildError: row.buildError,
    builtAt: toIsoOrNull(row.builtAt)
  }
}

/** The newest finished call of each of these frontends (a frontend's last rebuild), by frontend id. */
export async function lastFrontendDeliveries(db: DbOrTx, frontendIds: readonly string[]): Promise<Map<string, BuildHookDelivery>> {
  if (!frontendIds.length) return new Map()
  const rows = await db.selectDistinctOn([buildHookDeliveries.frontendId]).from(buildHookDeliveries)
    .where(and(inArray(buildHookDeliveries.frontendId, [...frontendIds]), ne(buildHookDeliveries.status, 'pending')))
    .orderBy(buildHookDeliveries.frontendId, desc(buildHookDeliveries.createdAt), desc(buildHookDeliveries.id))
  return new Map(rows.map(row => [row.frontendId!, deliveryOf(row)]))
}

/** The module `ctx` was made for; a build hook's log is kept per module. */
export function moduleOwner(ctx: ServiceContext): { module: string } {
  const name = moduleOfContext(ctx)
  if (!name) throw forbidden({ key: 'contentDelivery.errors.buildHookNeedsModule' }, 'A module\'s build hook is called with the context SHADE gave the module')
  return { module: name }
}

/**
 * The module's own build-hook calls, newest first (the website module's builds). The module checks its own permission
 * to read them first.
 */
export async function listBuildHooks(ctx: ServiceContext, query: z.input<typeof ListQuery>): Promise<Paginated<BuildHookDelivery>> {
  const owner = ownedBy(moduleOwner(ctx))
  const parsed = parseInput(ListQuery, query)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    db(ctx).select().from(buildHookDeliveries).where(owner).orderBy(desc(buildHookDeliveries.createdAt), desc(buildHookDeliveries.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(buildHookDeliveries).where(owner)
  ])
  return { items: rows.map(deliveryOf), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * The module's builder reports how a build went: every call of the module's build hook made before the build started,
 * not yet reported, gets the outcome (`pending` too: a fast builder reports before the call's answer is written).
 * - Permission `build.report`, which only a build token gets: not a read token, not a signed-in user.
 * - Audit `build.report` with the outcome and how many calls it settled.
 */
export async function reportBuildHooks(ctx: ServiceContext, input: z.input<typeof ReportBuildHookInput>): Promise<{ builds: number }> {
  assertCan(ctx.actor, 'build.report')
  const owner = moduleOwner(ctx)
  const { ok, error, startedAt } = parseInput(ReportBuildHookInput, input)
  const buildError = ok ? null : (error ?? 'The build failed')
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const settled = await settleBuildReport(tx, owner, { ok, error: buildError, startedAt: new Date(startedAt) })
    const builds = `${settled.length} build${settled.length === 1 ? '' : 's'}`
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'build.report',
      targetType: 'build',
      summary: ok ? `Build succeeded (${builds})` : `Build failed: ${buildError!.slice(0, 200)} (${builds})`,
      meta: { ok, startedAt, builds: settled }
    })
    return { builds: settled.length }
  })
}

/**
 * The retention job's part (kind `build-hook-deliveries`): deletes the calls made before `before`, except each owner's
 * newest, so a site or frontend not rebuilt for longer than the period still shows its last build. How many went.
 */
export async function purgeBuildHookDeliveries(db: DbOrTx, before: Date): Promise<number> {
  const newest = db.selectDistinctOn([buildHookDeliveries.frontendId, buildHookDeliveries.module], { id: buildHookDeliveries.id }).from(buildHookDeliveries)
    .orderBy(buildHookDeliveries.frontendId, buildHookDeliveries.module, desc(buildHookDeliveries.createdAt), desc(buildHookDeliveries.id))
  const gone = await db.delete(buildHookDeliveries)
    .where(and(lt(buildHookDeliveries.createdAt, before), notInArray(buildHookDeliveries.id, newest)))
    .returning({ id: buildHookDeliveries.id })
  return gone.length
}

registerRetention({
  key: 'build-hook-deliveries',
  label: 'retention.kinds.buildHookDeliveries',
  help: 'retention.kinds.buildHookDeliveriesHelp',
  defaultDays: 90,
  minDays: 7,
  purge: own(purgeBuildHookDeliveries)
})
