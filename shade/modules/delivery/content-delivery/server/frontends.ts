import { asc, eq, isNotNull } from 'drizzle-orm'
import type * as z from 'zod'
import { inTransaction, type ServiceContext, withDb } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { assertUnchangedSince, conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import type { OutboundSeams } from '../../../../kernel/outbound.ts'
import { postWebhook } from '../../../../kernel/post-webhook.ts'
import { isMaskedWebhook, maskWebhook } from '../../../../kernel/webhook-addresses.ts'
import { emitEvent, recordAudit } from '../../../../kernel/events/index.ts'
import { createRegistry } from '../../../../kernel/registry.ts'
import { buildHookRedirectMessage } from '../shared/build-hooks.ts'
import { deliverBuildHook, lastFrontendDeliveries, settleBuildReport, type BuildHookBurst } from './build-hooks.ts'
import { buildHookProblem, FrontendInput, UpdateFrontendInput, type Frontend } from '../shared/frontends.ts'
import type { BuildHookDelivery } from '../shared/build-hooks.ts'
import { ReportFrontendBuildInput } from '../shared/purge-targets.ts'
import './purge-targets.ts'
import { frontends as frontendsTable } from './frontends.sql.ts'
import { db, own } from './data.ts'

/*
 * More than one frontend (decision 0016): sites besides SHADE's own that show its content. Admins list them in the
 * settings; the account API's routes accept their origins (CORS) and every rebuild calls their build hooks too.
 */

type Row = typeof frontendsTable.$inferSelect

/**
 * Where SHADE's signed links land (decision 0002 point 21.8): the links page of the frontend that declares one (the first
 * by name when several do), so links open on a page of the client's own frontend; without, SHADE's own page (codes', which
 * asks through `linkLanding`). The registry is delivery's (RS9e), so the always-on delivery module imports no switched
 * module: codes calls `linkLanding` through this module's front door.
 */
export type LinkLanding = (handle: DbOrTx) => Promise<string | null>
const LANDINGS = createRegistry<LinkLanding>('link landing', 'refuse')

/** Registers where signed links land (this module's frontends do, at load). */
export function registerLinkLanding(name: string, landing: LinkLanding): void {
  LANDINGS.register(name, landing)
}

/** The address of the page a signed link opens on, or null when no registered landing has one. */
export async function linkLanding(ctx: ServiceContext): Promise<string | null> {
  const handle = db(ctx)
  for (const landing of LANDINGS.values()) {
    const page = await landing(handle)
    if (page) return page
  }
  return null
}

registerLinkLanding('frontends', own(async (db) => {
  const [row] = await db.select({ origin: frontendsTable.origin, linksPath: frontendsTable.linksPath }).from(frontendsTable)
    .where(isNotNull(frontendsTable.linksPath)).orderBy(asc(frontendsTable.name)).limit(1)
  return row?.linksPath ? `${row.origin}${row.linksPath}` : null
}))

function frontendOf(row: Row, lastRebuild: BuildHookDelivery | undefined): Frontend {
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    // Its path usually holds a token: shown masked, and sending the mask back keeps it (as the site settings' webhook).
    buildHookUrl: maskWebhook(row.buildHookUrl),
    buildHookProblem: row.buildHookUrl ? buildHookProblem(row.buildHookUrl) : null,
    previewPath: row.previewPath,
    linksPath: row.linksPath,
    // The newest finished call of its build hook, from the build hooks' one delivery log.
    lastRebuild: lastRebuild ? { at: lastRebuild.finishedAt ?? lastRebuild.createdAt, ok: lastRebuild.status === 'sent', error: lastRebuild.error } : null,
    lastBuild: row.lastBuildAt ? { at: row.lastBuildAt.toISOString(), ok: row.lastBuildOk ?? false, error: row.lastBuildError } : null,
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString()
  }
}

/** The frontends as the admin shows them, each with its last rebuild. */
async function frontendsOf(db: DbOrTx, rows: Row[]): Promise<Frontend[]> {
  const last = await lastFrontendDeliveries(db, rows.map(row => row.id))
  return rows.map(row => frontendOf(row, last.get(row.id)))
}

/** Every frontend. Permission `settings.read`. */
export async function listFrontends(ctx: ServiceContext): Promise<Frontend[]> {
  assertCan(ctx.actor, 'settings.read')
  return frontendsOf(db(ctx), await db(ctx).select().from(frontendsTable).orderBy(asc(frontendsTable.name)))
}

/** The frontends' origins, for the account API's CORS. No permission check: never sent out. */
export async function frontendOrigins(ctx: DataContext): Promise<string[]> {
  return (await db(ctx).select({ origin: frontendsTable.origin }).from(frontendsTable)).map(row => row.origin)
}

async function checkOrigin(ctx: ServiceContext, origin: string, except?: string): Promise<void> {
  const [taken] = await db(ctx).select({ id: frontendsTable.id }).from(frontendsTable).where(eq(frontendsTable.origin, origin))
  if (taken && taken.id !== except) throw conflict({ key: 'contentDelivery.errors.frontendListed' }, 'This frontend is listed already')
}

/** Adds a frontend. Permission `settings.update`. CONFLICT for an address listed already. Audit `settings.update`. */
export async function createFrontend(ctx: ServiceContext, input: z.input<typeof FrontendInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address, buildHookUrl, previewPath, linksPath } = parseInput(FrontendInput, input)
  const origin = new URL(address).origin
  await checkOrigin(ctx, origin)
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [created] = await tx.insert(frontendsTable).values({ name, origin, buildHookUrl, previewPath, linksPath }).returning()
    await recordAudit(withDb(ctx, tx), ctx, { action: 'settings.update', targetType: 'frontend', targetId: created!.id, summary: `Added the frontend ${name} (${origin})` })
    return created!
  })
  // Every container reads the frontends' origins again (CORS on the account API's routes; decision 0007 point 3).
  announce(ctx, 'site', 'frontends')
  return (await frontendsOf(db(ctx), [row]))[0]!
}

/**
 * Changes a frontend. Permission `settings.update`. NOT_FOUND; CONFLICT for an address listed already, and
 * (`common.errors.changedMeanwhile`) when `baseUpdatedAt` is sent and another admin changed it since: the form sends
 * every field, and would put back what they changed.
 */
export async function updateFrontend(ctx: ServiceContext, id: string, input: z.input<typeof UpdateFrontendInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address, buildHookUrl, previewPath, linksPath, baseUpdatedAt } = parseInput(UpdateFrontendInput, input)
  const origin = new URL(address).origin
  await checkOrigin(ctx, origin, id)
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const key = normalizeUuid(id)
    const [stored] = key ? await tx.select().from(frontendsTable).where(eq(frontendsTable.id, key)).for('update') : []
    if (!stored) throw notFound({ key: 'contentDelivery.errors.frontendNotFound' }, 'Frontend not found')
    assertUnchangedSince(baseUpdatedAt, stored.updatedAt)
    // The mask sent back keeps the stored build hook: it must pass the same rule as a new one (a plain-http address
    // stored before build hooks had to be https is refused here, until it is changed or cleared).
    if (isMaskedWebhook(input.buildHookUrl)) {
      if (stored.buildHookUrl && buildHookProblem(stored.buildHookUrl)) {
        throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'buildHookUrl', message: 'A build hook must start with https://', key: 'contentDelivery.errors.buildHookHttps' }])
      }
    }
    const [updated] = await tx.update(frontendsTable)
      .set({ name, origin, previewPath, linksPath, ...(isMaskedWebhook(input.buildHookUrl) ? {} : { buildHookUrl }), updatedAt: new Date() })
      .where(eq(frontendsTable.id, stored.id))
      .returning()
    await recordAudit(withDb(ctx, tx), ctx, { action: 'settings.update', targetType: 'frontend', targetId: stored.id, summary: `Changed the frontend ${name} (${origin})` })
    return updated!
  })
  announce(ctx, 'site', 'frontends')
  return (await frontendsOf(db(ctx), [row]))[0]!
}

/** Removes a frontend. Permission `settings.update`. NOT_FOUND. Audit `settings.update`. */
export async function deleteFrontend(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [deleted] = await tx.delete(frontendsTable).where(eq(frontendsTable.id, id)).returning()
    if (!deleted) throw notFound({ key: 'contentDelivery.errors.frontendNotFound' }, 'Frontend not found')
    await recordAudit(withDb(ctx, tx), ctx, { action: 'settings.update', targetType: 'frontend', targetId: id, summary: `Removed the frontend ${deleted.name}` })
  })
  announce(ctx, 'site', 'frontends')
}

/**
 * A frontend's builder reports how a build went (decision 0016 point 11.2), with a build token: the outcome is kept on
 * the frontend beside its last rebuild, and a build that `succeeded` writes `content-delivery.build.succeeded`, which
 * purges the caches in front of it (decision 0014).
 * - Permission `build.report`, which only a build token gets. NOT_FOUND for a frontend that isn't listed.
 * - Audit `build.report` with the outcome.
 */
export async function reportFrontendBuild(ctx: ServiceContext, id: string, input: z.input<typeof ReportFrontendBuildInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'build.report')
  const { ok, error } = parseInput(ReportFrontendBuildInput, input)
  const key = normalizeUuid(id)
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const buildError = ok ? null : (error ?? 'The build failed')
    const [updated] = key ? await tx.update(frontendsTable).set({ lastBuildAt: new Date(), lastBuildOk: ok, lastBuildError: buildError }).where(eq(frontendsTable.id, key)).returning() : []
    if (!updated) throw notFound({ key: 'contentDelivery.errors.frontendNotFound' }, 'Frontend not found')
    await recordAudit(withDb(ctx, tx), ctx, { action: 'build.report', targetType: 'frontend', targetId: updated.id, summary: ok ? `Build of ${updated.name} succeeded` : `Build of ${updated.name} failed: ${buildError!.slice(0, 200)}`, meta: { ok } })
    // The calls of its build hook made until now get the outcome too, in the build hooks' log.
    await settleBuildReport(tx, { frontendId: updated.id }, { ok, error: buildError })
    if (ok) await emitEvent(inTx, 'content-delivery.build.succeeded', { type: 'frontend', id: updated.id }, {})
    return updated
  })
  return (await frontendsOf(db(ctx), [row]))[0]!
}

/**
 * Calls every frontend's build hook (POST, 10 seconds each, `postWebhook`: https and public addresses only, the rule
 * the input schema saves by; the connection pinned to the checked address; a redirect is never followed and says where
 * it points), each call kept in the build hooks' one delivery log (`deliverBuildHook`), its newest the frontend's last
 * rebuild. Called by the rebuild trigger with each rebuild's `burst`. A build hook that fails is an outcome, never
 * thrown: `onFailure` hears it (the rebuild trigger puts it in the error log). A database that can't be read or
 * written is thrown (after every hook was called), so it is never taken for "no frontends".
 * `network`: stand-ins for the network (tests).
 */
export async function rebuildFrontends(db: DbOrTx, burst: BuildHookBurst, network: OutboundSeams = {}, onFailure?: (name: string, error: string) => Promise<void>): Promise<void> {
  const rows = await db.select().from(frontendsTable).where(isNotNull(frontendsTable.buildHookUrl))
  const outcomes = await Promise.allSettled(rows.map(async (row) => {
    // Another site's build hook is somewhere on the internet, never inside the server's own network.
    const { ok, error } = await deliverBuildHook({ db }, { frontendId: row.id }, burst,
      () => postWebhook(row.buildHookUrl!, { ...network, owner: 'content-delivery', redirectMessage: buildHookRedirectMessage }))
    if (!ok && onFailure) await onFailure(row.name, error ?? 'The build hook failed')
  }))
  const failed = outcomes.find(outcome => outcome.status === 'rejected')
  if (failed) throw failed.reason
}
