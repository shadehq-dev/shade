import type { ServiceContext } from '../../../kernel/context.ts'
import { isShadeError } from '../../../kernel/errors.ts'
import { OutboundFailure } from '../../../kernel/outbound.ts'
import { deliverBuildHook, pluginOwner, type BuildHookBurst, type BuildHookResult } from '../../content-delivery/server/index.ts'
import { buildHookRedirectMessage } from '../../content-delivery/shared/index.ts'
import { pluginFetch } from './network.ts'

/*
 * A plugin's call of the build hook of the site it keeps (the website plugin's, decision 0012), on the one build-hook
 * path: kept in the same delivery log as the frontends' calls (`deliverBuildHook`), through `pluginFetch`.
 */

/**
 * POSTs to the plugin's build hook through `pluginFetch` (decision 0011 point 13), under its `network` capability: https
 * to a declared host or a setting's own host, never an address inside the server's network, except the site runner's
 * `/rebuild` (`allowInternal: 'rebuild'`), which lives on that network and may be plain http. A redirect is not
 * followed (a public address could send the call on): the failed call says where it points, scheme and host only, and
 * that the address needs updating, in the words the frontends' calls use. 10 seconds. The call is kept in the build
 * hooks' log with the burst's reasons, `pending` until its answer. Never throws for the call's own failure.
 */
export async function callBuildHook(ctx: ServiceContext, url: string, burst: BuildHookBurst): Promise<BuildHookResult> {
  return deliverBuildHook(ctx.db, pluginOwner(ctx), burst, async () => {
    try {
      const answer = await pluginFetch(ctx, url, { method: 'POST', redirect: 'manual', allowInternal: 'rebuild' })
      if (answer.status >= 300 && answer.status < 400) return { ok: false, status: answer.status, error: buildHookRedirectMessage(answer.headers.get('location'), url) }
      return answer.ok ? { ok: true, status: answer.status, error: null } : { ok: false, status: answer.status, error: `The webhook answered ${answer.status}` }
    } catch (error) {
      // A refusal says why in the capability's words, with the address's scheme and host only (its path holds a token).
      if (isShadeError(error)) return { ok: false, status: null, error: error.message }
      if (error instanceof OutboundFailure && error.reason === 'timeout') return { ok: false, status: null, error: 'The webhook did not answer within 10 seconds' }
      if (error instanceof OutboundFailure && error.reason === 'unresolved') return { ok: false, status: null, error: 'The webhook’s host name was not found' }
      return { ok: false, status: null, error: 'The webhook could not be reached' }
    }
  })
}
