import { listProcessStatus, requestProcessRestart } from '@shadestack/core/services'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { param, query } from '../input.ts'

/*
 * Plugins' processes (routes/api.ts: /api/plugins/processes; decision 0013 point 12): their state on every worker for
 * the Plugins page, and an admin's Restart. `processes` is a reserved plugin name, so this never meets
 * `/api/plugins/<name>/*`, where the plugins' own routes live.
 */

const ProcessListQuery = z.strictObject({ plugin: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(100).optional() })

/** Every plugin's processes, or one plugin's (`?plugin=`), on every worker. */
export const index = async (c: Ctx) => c.json(await listProcessStatus(c.var.ctx, query(c, ProcessListQuery).plugin))

/** Restarts a process on every worker that has it; the workers follow within seconds. */
export async function restart(c: Ctx) {
  await requestProcessRestart(c.var.ctx, param(c, 'name'), param(c, 'process'))
  return c.body(null, 202)
}
