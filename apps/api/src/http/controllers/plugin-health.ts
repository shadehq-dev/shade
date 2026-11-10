import { listPluginHealth } from '@shadestack/core/services'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { query } from '../input.ts'

/*
 * Plugins' health (routes/api.ts: /api/plugins/health; decision 0010 point 23): what SHADE measured beside each
 * plugin's own check, for the Plugins page. `health` is a reserved plugin name, so this never meets
 * `/api/plugins/<name>/*`, where the plugins' own routes live.
 */

const HealthQuery = z.strictObject({ plugin: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(100).optional() })

/** Every installed plugin's health, or one plugin's (`?plugin=`). */
export const index = async (c: Ctx) => c.json(await listPluginHealth(c.var.ctx, query(c, HealthQuery).plugin))
