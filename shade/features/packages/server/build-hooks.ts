import type { ServiceContext } from '../../../kernel/context.ts'
import { isShadeError } from '../../../kernel/errors.ts'
import { OutboundFailure } from '../../../kernel/outbound.ts'
import { deliverBuildHook, moduleOwner, type BuildHookBurst, type BuildHookResult } from '../../../modules/delivery/content-delivery/server/index.ts'
import { buildHookRedirectMessage } from '../../../modules/delivery/content-delivery/shared/index.ts'
import { moduleFetch } from './network.ts'

/*
 * A module's call of the build hook of the site it keeps (the website module's, decision 0012), on the one build-hook
 * path: kept in the same delivery log as the frontends' calls (`deliverBuildHook`), through `moduleFetch`.
 */

/**
 * POSTs to the module's build hook through `moduleFetch` (decision 0011 point 13), under its `network` capability: https
 * to a declared host or a setting's own host, never an address inside the server's network, except the site runner's
 * `/rebuild` (`allowInternal: 'rebuild'`), which lives on that network and may be plain http. A redirect is not
 * followed (a public address could send the call on): the failed call says where it points, scheme and host only, and
 * that the address needs updating, in the words the frontends' calls use. 10 seconds. The call is kept in the build
 * hooks' log with the burst's reasons, `pending` until its answer. Never throws for the call's own failure.
 */
export async function callBuildHook(ctx: ServiceContext, url: string, burst: BuildHookBurst): Promise<BuildHookResult> {
  return deliverBuildHook(ctx, moduleOwner(ctx), burst, async () => {
    try {
      const answer = await moduleFetch(ctx, url, { method: 'POST', redirect: 'manual', allowInternal: 'rebuild' })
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
