import { listModuleHealth } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'
import { backgroundSchedules } from '../../bootstrap/worker.ts'

/*
 * The modules' health (routes/api.ts: /api/modules/health; decision 0003 point 20.6): what the kernel's fault boundary
 * measured for each module's schedules, queued jobs and errors, and which are paused, beside the modules' health.
 * `packages.read`.
 */

/** Every module's health. */
export const index = async (c: Ctx) => c.json(await listModuleHealth(c.var.ctx, await backgroundSchedules(c.var.runtime)))
