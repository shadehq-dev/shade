import { listDataMigrations, pauseDataMigration, resumeDataMigration, retryDataMigration } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'
import { param } from '../input.ts'

/** The background data migrations on Settings, with Pause, Resume and Retry (decision 0004 point 6.1; `features.manage`, admins only, audited). */
export const index = async (c: Ctx) => c.json(await listDataMigrations(c.var.ctx))
export const pause = async (c: Ctx) => c.json(await pauseDataMigration(c.var.ctx, param(c, 'id')))
export const resume = async (c: Ctx) => c.json(await resumeDataMigration(c.var.ctx, param(c, 'id')))
export const retry = async (c: Ctx) => c.json(await retryDataMigration(c.var.ctx, param(c, 'id')))
