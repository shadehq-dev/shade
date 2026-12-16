import { listBreakers, resetBreaker } from '../../../../kernel/breaker.ts'
import { recordAuditAlone } from '../../../../kernel/events/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import { notFound, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { RetryOutsideServiceInput, type OutsideService } from '../shared/health.ts'

/*
 * The outside services SHADE has stopped calling for a while (decision 0018 point 13.10), on the Modules page beside the
 * features' and the modules' health: each breaker that is not closed, with its owner, host, state, since when, the next
 * try and the last failure (a status or a reason, never a path or an answer's text). "Try now" lets the next call
 * through as the breaker's probe.
 */

/** The breakers that are not closed, oldest first. Permission: `packages.read`, as the features' and modules' health. */
export async function listOutsideServices(ctx: ServiceContext): Promise<OutsideService[]> {
  assertCan(ctx.actor, 'packages.read')
  return (await listBreakers()).map(breaker => ({
    key: breaker.key,
    owner: breaker.owner,
    host: breaker.host,
    state: breaker.state,
    since: new Date(breaker.since).toISOString(),
    retryAt: new Date(breaker.retryAt).toISOString(),
    lastFailure: breaker.lastFailure
  }))
}

/**
 * "Try now": the breaker goes half-open, so the next call to the service is its probe (decision 0018 point 13.10).
 * Permission: `modules.manage`, as resuming a feature. NOT_FOUND for a breaker that is not open (it closed meanwhile).
 * Audited as `breakers.reset`, and announced, so every container asks the shared breaker again at its next call to the
 * service. Returns the list as it is now.
 */
export async function retryOutsideService(ctx: ServiceContext, input: RetryOutsideServiceInput): Promise<OutsideService[]> {
  assertCan(ctx.actor, 'modules.manage')
  const { key } = parseInput(RetryOutsideServiceInput, input)
  const breaker = (await listBreakers()).find(found => found.key === key)
  if (!breaker || !await resetBreaker(key)) throw notFound({ key: 'health.outsideServices.errors.notOpen' }, 'SHADE is calling that service again already')
  await recordAuditAlone(ctx, ctx, {
    action: 'breakers.reset',
    targetType: 'breaker',
    targetId: key,
    summary: `Tried ${breaker.host} again for ${breaker.owner}`,
    meta: { owner: breaker.owner, host: breaker.host, state: breaker.state }
  })
  announce(ctx, 'breakers', 'reset')
  return listOutsideServices(ctx)
}
