import { count, desc } from 'drizzle-orm'
import type { Deploy } from '../../settings/shared/settings'
import { ListQuery, type Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { pageOf, toIso, toIsoOrNull } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server/audit'
import { readSiteSettings } from '../../settings/server/settings'

/** Deploy log, newest first. Permission: `deploy.read`. */
export async function listDeploys(ctx: ServiceContext, query: ListQuery): Promise<Paginated<Deploy>> {
  assertCan(ctx.actor, 'deploy.read')
  const parsed = parseInput(ListQuery, query)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(tables.deploys).orderBy(desc(tables.deploys.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(tables.deploys)
  ])
  return {
    items: rows.map(row => ({
      id: row.id,
      status: row.status,
      reasons: row.reasons,
      responseStatus: row.responseStatus,
      error: row.error,
      requestedById: row.requestedById,
      createdAt: toIso(row.createdAt),
      finishedAt: toIsoOrNull(row.finishedAt)
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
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
