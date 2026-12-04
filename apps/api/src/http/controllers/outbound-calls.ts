import { listOutboundCalls, setOutboundLimit } from '@shadestack/core/services'
import { SetOutboundLimitInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/*
 * Modules' calls out and the limits on them (routes/api.ts: /api/packages/outbound; decision 0011 point 13): the calls in
 * the last minute and the calls refused in the last hour for each module and host, with the limits in force
 * (`packages.read`), and an admin's tighter limit for one module (`packages.manage`). `outbound` is a reserved module name.
 */

/** The use and the limits. */
export const index = async (c: Ctx) => c.json(await listOutboundCalls(c.var.ctx))

/** An admin's limit for one module, or `callsPerMinute: null` to take it away. */
export const update = async (c: Ctx) => c.json(await setOutboundLimit(c.var.ctx, await body(c, SetOutboundLimitInput)))
