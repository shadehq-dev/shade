import { closeStep, currentRequestId, log, openStep, trace, type ServiceContext } from '@shadestack/core/services'
import type { Via } from '@shadestack/core/schema'
import type { Context, MiddlewareHandler } from 'hono'
import type { Runtime } from '../bootstrap/runtime.ts'
import type { AppEnv } from './env.ts'

/** The steps a request opened (`requestContext`), closed once it is answered (`closeRequestSteps`). */
export interface RequestSteps {
  closed: boolean
  open: ServiceContext[]
}

/**
 * The context of one request (decision 0019 point 8.3): `baseContext` in a step of its own, so what the request reads
 * once (a module's capabilities, a team member's groups) is kept until it is answered, and no longer: the step closes
 * then (`closeRequestSteps`), and a context kept past it (a timer, a body still streaming) reads every time. Its
 * principal is bound once (`bindPrincipal`) by the auth middleware or the module dispatcher. Not for what outlives a
 * request (an open socket, the sandbox host): those take `baseContext` and read every time.
 */
export function requestContext(c: Context<AppEnv>, via: Via): ServiceContext {
  const ctx = baseContext(c.var.runtime, via)
  const steps = c.var.steps
  // Made after the answer (a stream's later checks), or outside the app: no step, every read is live.
  if (!steps || steps.closed) return ctx
  const step = openStep(ctx)
  steps.open.push(step)
  return step
}

/** Closes the steps a request opened once it is answered, whatever the answer: nothing it kept outlives it. */
export const closeRequestSteps: MiddlewareHandler<AppEnv> = async (c, next) => {
  const steps: RequestSteps = { closed: false, open: [] }
  c.set('steps', steps)
  try {
    await next()
  } finally {
    steps.closed = true
    for (const step of steps.open.splice(0)) closeStep(step)
  }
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
    trustedModuleKeys: runtime.config.trustedModuleKeys,
    releaseKeys: runtime.config.releaseKeys,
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
