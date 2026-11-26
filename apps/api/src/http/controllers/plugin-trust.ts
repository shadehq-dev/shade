import { instanceTrust } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'

/*
 * The instance's trust (routes/api.ts: /api/plugins/trust; decision 0011), for the Plugins page's trust card. `trust`
 * is a reserved plugin name, so this never meets `/api/plugins/<name>/*`, where the plugins' own routes live.
 */

/**
 * The trusted keys by name and fingerprint, approvals (SHADE_PLUGIN_APPROVAL, and the approved packages with their
 * hashes), whether untrusted plugins are allowed, and the counts.
 */
export const show = async (c: Ctx) => {
  const { config } = c.var.runtime
  return c.json(await instanceTrust(c.var.ctx, { trustedPluginKeys: config.trustedPluginKeys, pluginApprovals: config.pluginApprovals, devPlugins: config.devPlugins }))
}
