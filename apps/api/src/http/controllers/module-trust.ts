import { instanceTrust } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'

/*
 * The instance's trust (routes/api.ts: /api/plugins/trust; decision 0011), for the Modules page's trust card. `trust`
 * is a reserved module name, so this never meets `/api/plugins/<name>/*`, where the modules' own routes live.
 */

/**
 * The trusted keys by name and fingerprint, approvals (SHADE_PLUGIN_APPROVAL, and the approved packages with their
 * hashes), whether untrusted modules are allowed, and the counts.
 */
export const show = async (c: Ctx) => {
  const { config } = c.var.runtime
  return c.json(await instanceTrust(c.var.ctx, { trustedModuleKeys: config.trustedModuleKeys, moduleApprovals: config.moduleApprovals, devModules: config.devModules }))
}
