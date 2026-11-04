import type { ServiceContext } from '@shadestack/core/services'
import type { Via } from '@shadestack/core/schema'
import type { Runtime } from '../bootstrap/runtime'

/** ServiceContext without an actor; auth middleware fills `actor`. Storage, rebuild, hooks and the Redis ports resolve lazily. */
export function baseContext(runtime: Runtime, via: Via): ServiceContext {
  return {
    db: runtime.db,
    actor: null,
    via,
    get files() {
      return runtime.files
    },
    get rebuild() {
      return runtime.rebuild
    },
    hooks: runtime.hooks,
    vault: runtime.vault,
    apiUrl: runtime.config.apiUrl,
    adminUrl: runtime.config.adminUrl,
    userUrl: runtime.config.userUrl,
    ...(runtime.config.MOLLIE_API_URL ? { providerUrls: { mollie: runtime.config.MOLLIE_API_URL } } : {}),
    trustedPluginKeys: runtime.config.trustedPluginKeys,
    previews: runtime.previews,
    ...(runtime.checks ? { checks: runtime.checks } : {}),
    // The host of the client's services (decision 0024), when SHADE_HOST_URL is set.
    ...(runtime.serviceHost ? { host: runtime.serviceHost } : {}),
    // The ports for work in flight (decision 0003), on Redis; made on first use, like storage.
    get leases() {
      return runtime.redis.ports.leases
    },
    get queue() {
      return runtime.redis.ports.queue
    },
    get messages() {
      return runtime.redis.ports.messages
    },
    get counters() {
      return runtime.redis.ports.counters
    },
    get cache() {
      return runtime.redis.ports.cache
    }
  }
}
