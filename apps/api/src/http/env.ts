import type { HttpBindings } from '@hono/node-server'
import type { ServiceContext } from '@shadestack/core/services'
import type { Context } from 'hono'
import type { Runtime } from '../bootstrap/runtime'

/** Hono environment shared by every route: node bindings + per-request variables. */
export interface AppEnv {
  Bindings: HttpBindings
  Variables: {
    runtime: Runtime
    /** Set by an auth middleware (`withSession`, `withToken`, `withAnonymous`) before the handler runs. */
    ctx: ServiceContext
    requestId: string
    /** Set by a plugin's cross-origin public route: other sites may load the answer (decision 0047). */
    crossOrigin?: boolean
  }
}

/** What a controller action receives: the request, its runtime and its `ctx` (`c.var.ctx`). */
export type Ctx = Context<AppEnv>
