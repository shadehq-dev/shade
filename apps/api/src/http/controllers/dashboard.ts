import { editedLately as editedLatelyService, getDashboardLayout, resetDashboardLayout, saveDashboardLayout } from '@shadestack/core/services'
import { DashboardScope, SaveDashboardLayoutInput } from '@shadestack/core/schema'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { body, query } from '../input.ts'

const ResetQuery = z.object({ scope: DashboardScope })

/** The signed-in team member's dashboard layout (routes/api.ts: /api/dashboard/layout; decision 0012 point 22). */
export const show = async (c: Ctx) => c.json(await getDashboardLayout(c.var.ctx))
export const update = async (c: Ctx) => c.json(await saveDashboardLayout(c.var.ctx, await body(c, SaveDashboardLayoutInput)))
export const reset = async (c: Ctx) => c.json(await resetDashboardLayout(c.var.ctx, query(c, ResetQuery).scope))

/** Core's module "Edited lately" (decision 0012 point 22.1): the entries changed last that the team member may open. */
export const editedLately = async (c: Ctx) => c.json(await editedLatelyService(c.var.ctx))
