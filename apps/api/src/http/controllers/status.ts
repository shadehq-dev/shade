import { getSystemStatus } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'

/**
 * The System status page (routes/api.ts: GET /api/status; decision 0019 point 11.8): queues, failed jobs this week, the
 * worker, database and storage size, the last backup and today's emails, for admins.
 */
export const show = async (c: Ctx) => {
  const { config } = c.var.runtime
  return c.json(await getSystemStatus(c.var.ctx, { here: config.runsBackground, backups: config.backups !== null }))
}
