import { backgroundWorkStatus, getBackupStatus } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'

/**
 * Whether background work runs (routes/api.ts: GET /api/health/worker; decision 0002 point 3): the admin's error on
 * every screen when no worker heartbeat came in for two minutes. Any signed-in team member; the details for admins.
 * Never an error on `all`.
 */
export const backgroundWork = async (c: Ctx) => c.json(await backgroundWorkStatus(c.var.ctx, { here: c.var.runtime.config.runsBackground }))

/** When the last good backup and restore rehearsal were, for admins (GET /api/health/backups; decision 0003 point 9.8); `enabled` is false without SHADE_BACKUP_URL. */
export const backups = async (c: Ctx) => c.json(await getBackupStatus(c.var.ctx, c.var.runtime.config.backups !== null))
