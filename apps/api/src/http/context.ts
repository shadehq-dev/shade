import { currentRequestId, log, openStep, trace, type ServiceContext } from '@shadestack/core/services'
import type { Via } from '@shadestack/core/schema'
import type { Runtime } from '../bootstrap/runtime.ts'

/**
 * The context of one request (decision 0019 point 8.3): `baseContext` in a step of its own, so what the request reads
 * once (a plugin's capabilities, a team member's groups) is kept until it is answered. Its principal is bound once
 * (`bindPrincipal`) by the auth middleware or the plugin dispatcher. Not for what outlives a request (an open socket, the
 * sandbox host): those take `baseContext` and read every time.
 */
export function requestContext(runtime: Runtime, via: Via): ServiceContext {
  return openStep(baseContext(runtime, via))
}

/** ServiceContext without an actor; auth middleware binds the principal. Storage, rebuild and the Redis ports resolve lazily. */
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
    // The request this context is made in (decision 0018 point 11.1); none for start-up and background work.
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
    // The host of the client's programs (decision 0006 point 2), when SHADE_PROGRAMS_URL is set.
    ...(runtime.programHost ? { programHost: runtime.programHost } : {}),
    // The ports for work in flight (decision 0007), on Redis; made on first use, like storage.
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
