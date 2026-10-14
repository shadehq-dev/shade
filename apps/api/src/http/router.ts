import type { Hono, MiddlewareHandler } from 'hono'
import type { AppEnv, Ctx } from './env'

/** A controller action, or route middleware (it calls `next`). */
export type Action = MiddlewareHandler<AppEnv> | ((c: Ctx) => Response | Promise<Response>)

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/**
 * A group of routes sharing a path prefix and middleware, like Laravel's
 * `Route::prefix('api')->middleware([...])->group(...)` (decision 0033). The group's middleware runs on its own
 * routes only: each route is registered with the middleware in front of its action, so a route is protected by the
 * group it is written in, never by a list of paths kept elsewhere.
 */
export class RouteGroup {
  constructor(
    private readonly app: Hono<AppEnv>,
    private readonly prefix = '',
    private readonly middleware: readonly MiddlewareHandler<AppEnv>[] = []
  ) {}

  /** A nested group: its prefix is added to this one's, its middleware runs after this one's. */
  group(options: { prefix?: string, middleware?: readonly MiddlewareHandler<AppEnv>[] }, define: (group: RouteGroup) => void): this {
    define(new RouteGroup(this.app, this.prefix + (options.prefix ?? ''), [...this.middleware, ...(options.middleware ?? [])]))
    return this
  }

  get(path: string, ...actions: Action[]) {
    return this.on(['GET'], path, ...actions)
  }

  post(path: string, ...actions: Action[]) {
    return this.on(['POST'], path, ...actions)
  }

  put(path: string, ...actions: Action[]) {
    return this.on(['PUT'], path, ...actions)
  }

  patch(path: string, ...actions: Action[]) {
    return this.on(['PATCH'], path, ...actions)
  }

  delete(path: string, ...actions: Action[]) {
    return this.on(['DELETE'], path, ...actions)
  }

  /** Several methods, or every one (`['GET', 'POST', 'PUT', 'PATCH', 'DELETE']`), on one path. */
  on(methods: Method[], path: string, ...actions: Action[]): this {
    const register = this.app.on as unknown as (methods: string[], path: string, ...handlers: unknown[]) => unknown
    register.call(this.app, methods, this.prefix + path, ...this.middleware, ...actions)
    return this
  }
}

/** Starts a group of routes on `app`. */
export function routes(app: Hono<AppEnv>, options: { prefix?: string, middleware?: readonly MiddlewareHandler<AppEnv>[] } = {}): RouteGroup {
  return new RouteGroup(app, options.prefix, options.middleware)
}
