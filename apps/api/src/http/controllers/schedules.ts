import { cancelSchedule, createSchedule, listSchedules } from '@shadestack/core/services'
import { CreateScheduleInput, ScheduleQuery } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

/** Scheduled publishing (routes/api.ts: /api/schedules; decision 0012). */
export const index = async (c: Ctx) => c.json(await listSchedules(c.var.ctx, query(c, ScheduleQuery)))
export const store = async (c: Ctx) => c.json(await createSchedule(c.var.ctx, await body(c, CreateScheduleInput)), 201)
export const cancel = async (c: Ctx) => c.json(await cancelSchedule(c.var.ctx, param(c, 'id')))
