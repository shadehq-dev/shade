import { listProcessStatus, requestProcessRestart } from '@shadestack/core/services'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { param, query } from '../input.ts'

/*
 * Modules' processes (routes/api.ts: /api/packages/processes; decision 0013 point 12): their state on every worker for
 * the Modules page, and an admin's Restart. `processes` is a reserved module name, so this never meets
 * `/api/packages/<name>/*`, where the modules' own routes live.
 */

const ProcessListQuery = z.strictObject({ plugin: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(100).optional() })

/** Every module's processes, or one module's (`?module=`), on every worker. */
export const index = async (c: Ctx) => c.json(await listProcessStatus(c.var.ctx, query(c, ProcessListQuery).plugin))

/** Restarts a process on every worker that has it; the workers follow within seconds. */
export async function restart(c: Ctx) {
  await requestProcessRestart(c.var.ctx, param(c, 'name'), param(c, 'process'))
  return c.body(null, 202)
}
