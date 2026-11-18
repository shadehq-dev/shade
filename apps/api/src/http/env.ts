import type { HttpBindings } from '@hono/node-server'
import type { ServiceContext } from '@shadestack/core/services'
import type { Context } from 'hono'
import type { Runtime } from '../bootstrap/runtime.ts'
import type { PluginAnswer } from './plugin-answers.ts'

/** Hono environment shared by every route: node bindings + per-request variables. */
export interface AppEnv {
  Bindings: HttpBindings
  Variables: {
    runtime: Runtime
    /** Set by an auth middleware (`withSession`, `withToken`, `withAnonymous`) before the handler runs. */
    ctx: ServiceContext
    requestId: string
    /** Set when an API token authenticated the request (`contextFromToken`): its call is recorded under it (`recordTokenRequests`). */
    apiTokenId?: string
    /** Set by a plugin's cross-origin public route: other sites may load the answer (decision 0010). */
    crossOrigin?: boolean
    /**
     * Set by the plugin route dispatcher for every request it takes: the answer's cache and security headers are set
     * from it once the answer is final (`finishPluginAnswer`, bootstrap/app.ts), whatever the handler sent.
     */
    pluginAnswer?: PluginAnswer
    /**
     * A page SHADE serves on the API with its own Content-Security-Policy (a signed link's page, decision 0055 point
     * 7.8): set by its action, kept over the API's policy (bootstrap/app.ts).
     */
    pagePolicy?: string
  }
}

/** What a controller action receives: the request, its runtime and its `ctx` (`c.var.ctx`). */
export type Ctx = Context<AppEnv>
