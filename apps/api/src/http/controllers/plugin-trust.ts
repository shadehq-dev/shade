import { instanceTrust } from '@shadestack/core/services'
import type { Ctx } from '../env'

/*
 * The instance's trust (routes/api.ts: /api/plugins/trust; decision 0007), for the Plugins page's trust card and the
 * indicator in its bar. `trust` is a reserved plugin name, so this never meets `/api/plugins/<name>/*`, where the
 * plugins' own routes live.
 */

/**
 * The trusted keys by name and fingerprint, approvals, whether untrusted plugins are allowed, and the counts.
 * Approvals show as off whatever SHADE_PLUGIN_APPROVAL says: the approval flow is not built yet (plugin platform
 * design §7.1, pull request 11), so nothing would be approved.
 */
export const show = async (c: Ctx) => {
  const { config } = c.var.runtime
  return c.json(await instanceTrust(c.var.ctx, { trustedPluginKeys: config.trustedPluginKeys, pluginApprovals: false, devPlugins: config.devPlugins }))
}
