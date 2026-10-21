import type { ServiceContext } from '../../../kernel/context'
import type { TrustInfo } from '../shared/trust'

/*
 * The instance's trust indicator (decision 0007): which keys it trusts, whether approvals are on, whether untrusted
 * plugins are allowed, and how many plugins of each kind it has.
 *
 * Scaffold (plugin platform, Phase 3): the signature only. Not exported from `@shadestack/core/services` until built.
 */

/** What the API's configuration says about trust (`config.ts` is the only reader of the environment). */
export interface InstanceTrustConfig {
  trustedPluginKeys: readonly { name: string, publicKey: string }[]
  pluginApprovals: boolean
  /** Development folders loaded (`SHADE_DEV_PLUGINS`). */
  devPlugins: readonly string[]
}

/** The trust indicator (`plugins.read`): keys by name and fingerprint, approvals, untrusted plugins allowed, counts. */
export async function instanceTrust(ctx: ServiceContext, config: InstanceTrustConfig): Promise<TrustInfo> {
  void [ctx, config]
  // TODO(Dimitri): Keys (names and fingerprints), approvals, untrusted plugins allowed, counts (plugin platform design
  // §5 item 1).
  throw new Error('Not built yet: instanceTrust')
}
