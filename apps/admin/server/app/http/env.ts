import type { HttpBindings } from '@hono/node-server'
import type { ServiceContext } from '@shadecms/shade/core'
import type { Runtime } from '../runtime'

/** Hono environment shared by every route: node bindings + per-request variables. */
export interface AppEnv {
  Bindings: HttpBindings
  Variables: {
    runtime: Runtime
    /** Set by an auth middleware (`withSession`, `withToken`, `withAnonymous`) before the handler runs. */
    ctx: ServiceContext
    requestId: string
  }
}
