import { currentRequestId, log, trace, type ServiceContext } from '@shadestack/core/services'
import type { Via } from '@shadestack/core/schema'
import type { Runtime } from '../bootstrap/runtime.ts'

/** ServiceContext without an actor; auth middleware fills `actor`. Storage, rebuild and the Redis ports resolve lazily. */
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
    log,
    trace,
    // The request this context is made in (decision 0019 point 11.1); none for start-up and background work.
    ...(currentRequestId() ? { requestId: currentRequestId()! } : {}),
    vault: runtime.vault,
    apiUrl: runtime.config.apiUrl,
    adminUrl: runtime.config.adminUrl,
    accountUrl: runtime.config.accountUrl,
    providerUrls: runtime.config.providerUrls,
    internalSmtp: runtime.config.SHADE_SMTP_ALLOW_INTERNAL,
    teamOidcRequired: runtime.config.oidc?.required ?? false,
    trustedPluginKeys: runtime.config.trustedPluginKeys,
    previews: runtime.previews,
    errorReporter: runtime.errorReporter,
    ...(runtime.threadTasks ? { threadTasks: runtime.threadTasks } : {}),
    // The host of the client's programs (decision 0002 point 14), when SHADE_PROGRAMS_URL is set.
    ...(runtime.programHost ? { programHost: runtime.programHost } : {}),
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
