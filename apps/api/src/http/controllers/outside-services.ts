import { listOutsideServices, retryOutsideService } from '@shadestack/core/services'
import { RetryOutsideServiceInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/*
 * The outside services SHADE stopped calling for a while (routes/api.ts: /api/outside-services; decision 0018 point 13 point
 * 10): their breakers that are not closed (`plugins.read`), and "Try now" (`features.manage`).
 */

/** The breakers that are not closed. */
export const index = async (c: Ctx) => c.json(await listOutsideServices(c.var.ctx))

/** "Try now": the next call to the service is the breaker's probe. */
export const retry = async (c: Ctx) => c.json(await retryOutsideService(c.var.ctx, await body(c, RetryOutsideServiceInput)))
