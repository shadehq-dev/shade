import type { Deploy } from '../../settings/shared/settings'
import type { ListQuery, Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'

/** Deploy log, newest first. Permission: `deploy.read`. Paginate. */
export async function listDeploys(_ctx: ServiceContext, _query: ListQuery): Promise<Paginated<Deploy>> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}

/**
 * Manual "Deploy now".
 * - Permission: `deploy.trigger`.
 * - VALIDATION "No deploy webhook configured" when settings have none.
 * - `ctx.deploy.request('manual deploy', actor.id)` then `await ctx.deploy.flush()` so it fires immediately.
 * - Audit `deploy.trigger`.
 */
export async function requestDeploy(_ctx: ServiceContext): Promise<void> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}
