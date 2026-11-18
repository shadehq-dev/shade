import { asc, eq, isNotNull } from 'drizzle-orm'
import type * as z from 'zod'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { assertUnchangedSince, conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import type { OutboundSeams } from '../../../kernel/outbound.ts'
import { postWebhook } from '../../../kernel/post-webhook.ts'
import { isMaskedWebhook, maskWebhook } from '../../../kernel/webhook-addresses.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { emitEvent } from '../../events/server/index.ts'
import { registerLinkLanding } from '../../../business/codes/server/index.ts'
import { buildHookRedirectMessage } from '../shared/build-hooks.ts'
import { buildHookProblem, FrontendInput, UpdateFrontendInput, type Frontend } from '../shared/frontends.ts'
import { ReportFrontendBuildInput } from '../shared/purge-targets.ts'
import './purge-targets.ts'
import { frontends as frontendsTable } from './frontends.sql.ts'

/*
 * More than one frontend (decision 0017): sites besides SHADE's own that show its content. Admins list them in the
 * settings; the user API's routes accept their origins (CORS) and every rebuild calls their build hooks too.
 */

type Row = typeof frontendsTable.$inferSelect

/**
 * Where SHADE's signed links land (decision 0055 point 7.8): the links page of the frontend that declares one (the first
 * by name when several do), so links open on a page of the client's own frontend; without, SHADE's own page.
 */
registerLinkLanding('frontends', async (db) => {
  const [row] = await db.select({ origin: frontendsTable.origin, linksPath: frontendsTable.linksPath }).from(frontendsTable)
    .where(isNotNull(frontendsTable.linksPath)).orderBy(asc(frontendsTable.name)).limit(1)
  return row?.linksPath ? `${row.origin}${row.linksPath}` : null
})

function frontendOf(row: Row): Frontend {
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    // Its path usually holds a token: shown masked, and sending the mask back keeps it (as the site settings' webhook).
    buildHookUrl: maskWebhook(row.buildHookUrl),
    buildHookProblem: row.buildHookUrl ? buildHookProblem(row.buildHookUrl) : null,
    previewPath: row.previewPath,
    linksPath: row.linksPath,
    lastRebuild: row.lastRebuildAt ? { at: row.lastRebuildAt.toISOString(), ok: row.lastRebuildOk ?? false, error: row.lastRebuildError } : null,
    lastBuild: row.lastBuildAt ? { at: row.lastBuildAt.toISOString(), ok: row.lastBuildOk ?? false, error: row.lastBuildError } : null,
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString()
  }
}

/** Every frontend. Permission `settings.read`. */
export async function listFrontends(ctx: ServiceContext): Promise<Frontend[]> {
  assertCan(ctx.actor, 'settings.read')
  return (await ctx.db.select().from(frontendsTable).orderBy(asc(frontendsTable.name))).map(frontendOf)
}

/** The frontends' origins, for the user API's CORS. No permission check: never sent out. */
export async function frontendOrigins(db: DbOrTx): Promise<string[]> {
  return (await db.select({ origin: frontendsTable.origin }).from(frontendsTable)).map(row => row.origin)
}

async function checkOrigin(ctx: ServiceContext, origin: string, except?: string): Promise<void> {
  const [taken] = await ctx.db.select({ id: frontendsTable.id }).from(frontendsTable).where(eq(frontendsTable.origin, origin))
  if (taken && taken.id !== except) throw conflict({ key: 'publishing.errors.frontendListed' }, 'This frontend is listed already')
}

/** Adds a frontend. Permission `settings.update`. CONFLICT for an address listed already. Audit `settings.update`. */
export async function createFrontend(ctx: ServiceContext, input: z.input<typeof FrontendInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address, buildHookUrl, previewPath, linksPath } = parseInput(FrontendInput, input)
  const origin = new URL(address).origin
  await checkOrigin(ctx, origin)
  const row = await ctx.db.transaction(async (tx) => {
    const [created] = await tx.insert(frontendsTable).values({ name, origin, buildHookUrl, previewPath, linksPath }).returning()
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: created!.id, summary: `Added the frontend ${name} (${origin})` })
    return created!
  })
  // Every container reads the frontends' origins again (CORS on the user API's routes; decision 0003 point 3).
  announce(ctx, 'site', 'frontends')
  return frontendOf(row)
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
  const row = await ctx.db.transaction(async (tx) => {
    const key = normalizeUuid(id)
    const [stored] = key ? await tx.select().from(frontendsTable).where(eq(frontendsTable.id, key)).for('update') : []
    if (!stored) throw notFound({ key: 'publishing.errors.frontendNotFound' }, 'Frontend not found')
    assertUnchangedSince(baseUpdatedAt, stored.updatedAt)
    // The mask sent back keeps the stored build hook: it must pass the same rule as a new one (a plain-http address
    // stored before build hooks had to be https is refused here, until it is changed or cleared).
    if (isMaskedWebhook(input.buildHookUrl)) {
      if (stored.buildHookUrl && buildHookProblem(stored.buildHookUrl)) {
        throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'buildHookUrl', message: 'A build hook must start with https://', key: 'publishing.errors.buildHookHttps' }])
      }
    }
    const [updated] = await tx.update(frontendsTable)
      .set({ name, origin, previewPath, linksPath, ...(isMaskedWebhook(input.buildHookUrl) ? {} : { buildHookUrl }), updatedAt: new Date() })
      .where(eq(frontendsTable.id, stored.id))
      .returning()
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: stored.id, summary: `Changed the frontend ${name} (${origin})` })
    return updated!
  })
  announce(ctx, 'site', 'frontends')
  return frontendOf(row)
}

/** Removes a frontend. Permission `settings.update`. NOT_FOUND. Audit `settings.update`. */
export async function deleteFrontend(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(frontendsTable).where(eq(frontendsTable.id, id)).returning()
    if (!deleted) throw notFound({ key: 'publishing.errors.frontendNotFound' }, 'Frontend not found')
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: id, summary: `Removed the frontend ${deleted.name}` })
  })
  announce(ctx, 'site', 'frontends')
}

/**
 * A frontend's builder reports how a build went (decision 0017 point 11.2), with a build token: the outcome is kept on
 * the frontend beside its last rebuild, and a build that `succeeded` writes `publishing.build.succeeded`, which
 * purges the caches in front of it (decision 0051).
 * - Permission `build.report`, which only a build token gets. NOT_FOUND for a frontend that isn't listed.
 * - Audit `build.report` with the outcome.
 */
export async function reportFrontendBuild(ctx: ServiceContext, id: string, input: z.input<typeof ReportFrontendBuildInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'build.report')
  const { ok, error } = parseInput(ReportFrontendBuildInput, input)
  const key = normalizeUuid(id)
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = inTx.db
    const buildError = ok ? null : (error ?? 'The build failed')
    const [updated] = key ? await tx.update(frontendsTable).set({ lastBuildAt: new Date(), lastBuildOk: ok, lastBuildError: buildError }).where(eq(frontendsTable.id, key)).returning() : []
    if (!updated) throw notFound({ key: 'publishing.errors.frontendNotFound' }, 'Frontend not found')
    await recordAudit(tx, ctx, { action: 'build.report', targetType: 'frontend', targetId: updated.id, summary: ok ? `Build of ${updated.name} succeeded` : `Build of ${updated.name} failed: ${buildError!.slice(0, 200)}`, meta: { ok } })
    if (ok) await emitEvent(inTx, 'publishing.build.succeeded', { type: 'frontend', id: updated.id }, {})
    return updated
  })
  return frontendOf(row)
}

/**
 * Calls every frontend's build hook (POST, 10 seconds each, `postWebhook`: https and public addresses only, the rule
 * the input schema saves by; the connection pinned to the checked address; a redirect is never followed and says where
 * it points) and keeps the outcome on the frontend. Called by the rebuild trigger with each rebuild. A build hook that
 * fails is an outcome, never thrown: `onFailure` hears it (the rebuild trigger puts it in the error log). A database
 * that can't be read or written is thrown (after every hook was called), so it is never taken for "no frontends".
 * `network`: stand-ins for the network (tests).
 */
export async function rebuildFrontends(db: DbOrTx, network: OutboundSeams = {}, onFailure?: (name: string, error: string) => Promise<void>): Promise<void> {
  const rows = await db.select().from(frontendsTable).where(isNotNull(frontendsTable.buildHookUrl))
  const outcomes = await Promise.allSettled(rows.map(async (row) => {
    // Another site's build hook is somewhere on the internet, never inside the server's own network.
    const { ok, error } = await postWebhook(row.buildHookUrl!, { ...network, owner: 'publishing', redirectMessage: buildHookRedirectMessage })
    await db.update(frontendsTable).set({ lastRebuildAt: new Date(), lastRebuildOk: ok, lastRebuildError: error }).where(eq(frontendsTable.id, row.id))
    if (!ok && onFailure) await onFailure(row.name, error ?? 'The build hook failed')
  }))
  const failed = outcomes.find(outcome => outcome.status === 'rejected')
  if (failed) throw failed.reason
}
