import { listFeatureHealth } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'
import { backgroundSchedules } from '../../bootstrap/worker.ts'

/*
 * The core features' health (routes/api.ts: /api/features/health; decision 0004 point 20.6): what SHADE measured for each
 * feature's schedules, queued jobs and errors, and which are paused, beside the plugins' health. `plugins.read`.
 */

/** Every core feature's health. */
export const index = async (c: Ctx) => c.json(await listFeatureHealth(c.var.ctx, await backgroundSchedules(c.var.runtime)))
