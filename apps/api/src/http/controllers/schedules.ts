import { cancelSchedule, createSchedule, listSchedules, listUpcomingSchedules } from '@shadestack/core/services'
import { CreateScheduleInput, ScheduleQuery } from '@shadestack/core/schema'
import type { Ctx } from '../env'
import { body, param, query } from '../input'

/** Scheduled publishing (routes/api.ts: /api/schedules; decision 0035). */
export const index = async (c: Ctx) => c.json(await listSchedules(c.var.ctx, query(c, ScheduleQuery)))
export const upcoming = async (c: Ctx) => c.json(await listUpcomingSchedules(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createSchedule(c.var.ctx, await body(c, CreateScheduleInput)), 201)
export const cancel = async (c: Ctx) => c.json(await cancelSchedule(c.var.ctx, param(c, 'id')))
