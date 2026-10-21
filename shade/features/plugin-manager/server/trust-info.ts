import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context'
import { assertCan } from '../../../kernel/permissions'
import type { ShadePlugin } from '../../../kernel/plugins/define'
import { installedPlugins } from '../../../kernel/plugins/loader'
import { keyFingerprint } from '../../../kernel/plugins/signing'
import type { PluginTrust } from '../../../kernel/plugins/trust'
import type { PluginTrustView, TrustInfo } from '../shared/trust'
import { pluginUploads } from './uploads.sql'

/*
 * Trust as the Plugins page shows it (decision 0007): the instance's trust card (which keys it trusts, whether approvals
 * are on, whether untrusted plugins are allowed, how many plugins of each kind it runs) and each plugin's badge. Both
 * are read from what SHADE worked out (`trustOf`, at start), never from a plugin.
 */

/** What the API's configuration says about trust (`config.ts` is the only reader of the environment). */
export interface InstanceTrustConfig {
  trustedPluginKeys: readonly { name: string, publicKey: string }[]
  pluginApprovals: boolean
  /** Development folders loaded (`SHADE_DEV_PLUGINS`). */
  devPlugins: readonly string[]
}

/**
 * The instance's trust card (`GET /api/plugins/trust`). Permission: `plugins.read`.
 * - `keys`: each trusted key's name and fingerprint (the first 8 hex characters of SHA-256 of the key), never the key.
 * - `approvalsOn`: as the API passes it; it passes false until the approval flow is built (plugin platform design
 *   §7.1, pull request 11).
 * - `untrustedAllowed`: the "Allow untrusted plugins" switch (off by default).
 * - `counts`: the plugins this process runs, trusted (server packages and development folders) and untrusted.
 */
export async function instanceTrust(ctx: ServiceContext, config: InstanceTrustConfig): Promise<TrustInfo> {
  assertCan(ctx.actor, 'plugins.read')
  const [uploads] = await ctx.db.select({ allowed: pluginUploads.allowed }).from(pluginUploads).where(eq(pluginUploads.id, 1))
  const plugins = installedPlugins()
  const untrusted = plugins.filter(plugin => plugin.sandbox).length
  return {
    keys: config.trustedPluginKeys.map(key => ({ name: key.name, fingerprint: keyFingerprint(key.publicKey) })),
    approvalsOn: config.pluginApprovals,
    untrustedAllowed: uploads?.allowed ?? false,
    development: config.devPlugins.length > 0,
    counts: { trusted: plugins.length - untrusted, untrusted }
  }
}

/**
 * A plugin's badge: an untrusted plugin's from its sandbox package (who signed it, as checked at install); a trusted
 * plugin's from the trust worked out at start (`trust`: name → `trustOf`'s answer), without the development folder's
 * path. Null for a plugin that this process loaded in none of those ways (core's own tests load fixtures directly).
 */
export function pluginTrustView(plugin: ShadePlugin, trust: Readonly<Record<string, PluginTrust>>): PluginTrustView | null {
  if (plugin.sandbox) return { level: 'untrusted', by: 'sandbox', signedBy: plugin.sandbox.signedBy ?? null }
  const known = Object.hasOwn(trust, plugin.name) ? trust[plugin.name]! : null
  if (!known || known.level !== 'trusted') return null
  switch (known.by) {
    case 'signature': return { level: 'trusted', by: 'signature', signedBy: known.key }
    case 'approval': return { level: 'trusted', by: 'approval', approvedBy: known.approvedBy, approvedAt: known.approvedAt, hash: known.hash }
    case 'development': return { level: 'trusted', by: 'development' }
  }
}
