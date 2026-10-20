import type { ServiceContext } from '@shadestack/core/services'
import type { Via } from '@shadestack/core/schema'
import type { Runtime } from '../bootstrap/runtime'

/** ServiceContext without an actor; auth middleware fills `actor`. Storage, deploy and hooks resolve lazily. */
export function baseContext(runtime: Runtime, via: Via): ServiceContext {
  return {
    db: runtime.db,
    actor: null,
    via,
    get storage() {
      return runtime.storage
    },
    get deploy() {
      return runtime.deploy
    },
    hooks: runtime.hooks,
    vault: runtime.vault,
    publicUrl: runtime.config.PUBLIC_URL,
    visitorUrl: runtime.config.visitorUrl,
    ...(runtime.config.MOLLIE_API_URL ? { providerUrls: { mollie: runtime.config.MOLLIE_API_URL } } : {}),
    trustedPluginKeys: runtime.config.trustedPluginKeys,
    previews: runtime.previews,
    ...(runtime.checks ? { checks: runtime.checks } : {})
  }
}
