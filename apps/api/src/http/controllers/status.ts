import { getSystemStatus } from '@shadestack/core/services'
import { generatedSecretNames, KEPT_SECRETS, keptSecretsFingerprint } from '../../instance-secrets.ts'
import type { Ctx } from '../env.ts'

/**
 * The System status page (routes/api.ts: GET /api/status; decision 0018 point 11.8): queues, failed jobs this week, the
 * worker, database and storage size, the last backup and today's emails, for admins.
 */
export const show = async (c: Ctx) => {
  const { config } = c.var.runtime
  const generated = generatedSecretNames().filter(name => (KEPT_SECRETS as readonly string[]).includes(name))
  const fingerprint = keptSecretsFingerprint({ APP_SECRET: config.APP_SECRET, SHADE_BACKUP_KEY: config.SHADE_BACKUP_KEY })
  return c.json(await getSystemStatus(c.var.ctx, { here: config.runsBackground, backups: config.backups !== null, keptSecrets: { generated, fingerprint } }))
}
