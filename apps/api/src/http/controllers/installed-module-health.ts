import { listInstalledModuleHealth } from '@shadestack/core/services'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { query } from '../input.ts'

/*
 * Modules' health (routes/api.ts: /api/packages/health; decision 0013 point 19): what SHADE measured beside each
 * module's own check, for the Modules page. `health` is a reserved module name, so this never meets
 * `/api/packages/<name>/*`, where the modules' own routes live.
 */

const HealthQuery = z.strictObject({ plugin: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(100).optional() })

/** Every installed module's health, or one module's (`?module=`). */
export const index = async (c: Ctx) => c.json(await listInstalledModuleHealth(c.var.ctx, query(c, HealthQuery).plugin))
