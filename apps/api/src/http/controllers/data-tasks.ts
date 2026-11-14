import { listDataTasks, pauseDataTask, resumeDataTask, retryDataTask } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'
import { param } from '../input.ts'

/** The background data tasks on Settings, with Pause, Resume and Retry (decision 0002 point 6.1; `features.manage`, admins only, audited). */
export const index = async (c: Ctx) => c.json(await listDataTasks(c.var.ctx))
export const pause = async (c: Ctx) => c.json(await pauseDataTask(c.var.ctx, param(c, 'id')))
export const resume = async (c: Ctx) => c.json(await resumeDataTask(c.var.ctx, param(c, 'id')))
export const retry = async (c: Ctx) => c.json(await retryDataTask(c.var.ctx, param(c, 'id')))
