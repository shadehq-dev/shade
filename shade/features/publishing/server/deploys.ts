import { and, count, desc, eq, isNull, lte } from 'drizzle-orm'
import type * as z from 'zod'
import { ReportBuildInput, type Deploy } from '../../settings/shared/settings'
import { ListQuery, type Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { pageOf, toIso, toIsoOrNull } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server/audit'
import { readSiteSettings } from '../../settings/server/settings'

/**
 * A webhook call takes at most 10 seconds; a deploy still `pending` a minute after it started was cut off (the CMS
 * stopped during the call). It is shown as failed, so the admin stops waiting for it.
 */
const INTERRUPTED_AFTER_MS = 60_000

/** Deploy log, newest first; an interrupted deploy reads as failed. Permission: `deploy.read`. */
export async function listDeploys(ctx: ServiceContext, query: ListQuery): Promise<Paginated<Deploy>> {
  assertCan(ctx.actor, 'deploy.read')
  const parsed = parseInput(ListQuery, query)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(tables.deploys).orderBy(desc(tables.deploys.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(tables.deploys)
  ])
  const interrupted = (row: typeof rows[number]) => row.status === 'pending' && Date.now() - row.createdAt.getTime() > INTERRUPTED_AFTER_MS
  return {
    items: rows.map(row => ({
      id: row.id,
      status: interrupted(row) ? 'failed' : row.status,
      reasons: row.reasons,
      responseStatus: row.responseStatus,
      error: interrupted(row) ? 'Interrupted: the CMS stopped during the webhook call' : row.error,
      requestedById: row.requestedById,
      createdAt: toIso(row.createdAt),
      finishedAt: toIsoOrNull(row.finishedAt),
      buildStatus: row.buildStatus ?? null,
      buildError: row.buildError,
      builtAt: toIsoOrNull(row.builtAt)
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}

/**
 * The builder reports how a build went (the site runner, with the site's read token): every sent deploy from before
 * the build started, not yet reported, gets the outcome. That is what "Site up to date" in the admin waits for.
 * - Permission: `deploy.read`, which a read token keeps (a read token only gets `….read` actions). The report
 *   changes nothing but the build status of deploys that were already sent, and only the read API exposes it.
 * - No audit entry: builds are frequent, and the deploy log itself is the record.
 */
export async function reportBuild(ctx: ServiceContext, input: z.input<typeof ReportBuildInput>): Promise<{ deploys: number }> {
  assertCan(ctx.actor, 'deploy.read')
  const { ok, error, startedAt } = parseInput(ReportBuildInput, input)
  const rows = await ctx.db.update(tables.deploys)
    .set({ buildStatus: ok ? 'succeeded' : 'failed', buildError: ok ? null : (error ?? 'The build failed'), builtAt: new Date() })
    .where(and(eq(tables.deploys.status, 'sent'), isNull(tables.deploys.buildStatus), lte(tables.deploys.createdAt, new Date(startedAt))))
    .returning({ id: tables.deploys.id })
  return { deploys: rows.length }
}

/**
 * Manual "Deploy now".
 * - Permission: `deploy.trigger`. VALIDATION "No deploy webhook configured" when the settings have none.
 * - Requests a deploy and fires it at once. Audit `deploy.trigger`.
 */
export async function requestDeploy(ctx: ServiceContext): Promise<void> {
  assertCan(ctx.actor, 'deploy.trigger')
  if (!(await readSiteSettings(ctx.db)).deployWebhookUrl) throw validation('No deploy webhook configured', [{ path: 'deployWebhookUrl', message: 'Add the deploy webhook in the site settings first' }])
  await recordAudit(ctx.db, ctx, { action: 'deploy.trigger', targetType: 'deploy', summary: 'Requested a deploy of the site' })
  ctx.deploy.request('manual deploy', ctx.actor.id)
  await ctx.deploy.flush()
}
