import type { Hono, MiddlewareHandler } from 'hono'
import type * as z from 'zod'
import type { AppEnv, Ctx } from './env.ts'

/** A controller action, or route middleware (it calls `next`). */
export type Action = MiddlewareHandler<AppEnv> | ((c: Ctx) => Response | Promise<Response>)

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/**
 * What a route of the versioned API does and takes, for its OpenAPI document (decision 0004): written next to the
 * route with `doc(...)`, from the same schemas the controller parses with.
 */
export interface RouteDoc {
  summary: string
  description?: string
  /** The query string's fields. */
  query?: z.ZodObject
  /** The request body. */
  body?: z.ZodType
  /** How the body is sent; `application/json` by default. */
  bodyType?: string
  /** What it answers when it is done, when it says so (a plugin route's `answer`). */
  answer?: z.ZodType
  /** Who may call it: a read token, a visitor's session cookie, or anyone. Defaults to the group's. */
  auth?: 'readToken' | 'dataToken' | 'userSession' | 'none'
}

/** A described route, as a group records it. */
export interface DescribedRoute {
  method: Method
  path: string
  tag: string
  auth: NonNullable<RouteDoc['auth']>
  doc: RouteDoc
}

const DOC = Symbol('route doc')
type DocMarker = { [DOC]: RouteDoc }

/** Describes the route it is passed to (`.get('/site', doc({ summary: '…' }), read.site)`); not run as middleware. */
export function doc(description: RouteDoc): Action {
  return Object.assign((async (_c, next) => next()) as MiddlewareHandler<AppEnv>, { [DOC]: description })
}

const docOf = (action: Action): RouteDoc | undefined => (action as Partial<DocMarker>)[DOC]

interface GroupOptions {
  prefix?: string
  middleware?: readonly MiddlewareHandler<AppEnv>[]
  /** Where described routes are recorded, with the OpenAPI tag and default auth of this group. */
  document?: { routes: DescribedRoute[], tag: string, auth: NonNullable<RouteDoc['auth']> }
}

/**
 * A group of routes sharing a path prefix and middleware, like Laravel's
 * `Route::prefix('api')->middleware([...])->group(...)` (decision 0004). The group's middleware runs on its own
 * routes only: each route is registered with the middleware in front of its action, so a route is protected by the
 * group it is written in, never by a list of paths kept elsewhere.
 */
export class RouteGroup {
  private readonly app: Hono<AppEnv>
  private readonly prefix: string
  private readonly middleware: readonly MiddlewareHandler<AppEnv>[]
  private readonly document: GroupOptions['document'] | undefined

  constructor(app: Hono<AppEnv>, prefix = '', middleware: readonly MiddlewareHandler<AppEnv>[] = [], document?: GroupOptions['document']) {
    this.app = app
    this.prefix = prefix
    this.middleware = middleware
    this.document = document
  }

  /** A nested group: its prefix is added to this one's, its middleware runs after this one's. */
  group(options: Omit<GroupOptions, 'document'>, define: (group: RouteGroup) => void): this {
    define(new RouteGroup(this.app, this.prefix + (options.prefix ?? ''), [...this.middleware, ...(options.middleware ?? [])], this.document))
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
    const described = actions.map(docOf).find(Boolean)
    if (described && this.document) {
      const { routes, tag, auth } = this.document
      for (const method of methods) routes.push({ method, path: this.prefix + path, tag, auth: described.auth ?? auth, doc: described })
    }
    const register = this.app.on as unknown as (methods: string[], path: string, ...handlers: unknown[]) => unknown
    register.call(this.app, methods, this.prefix + path, ...this.middleware, ...actions.filter(action => !docOf(action)))
    return this
  }
}

/** Starts a group of routes on `app`. */
export function routes(app: Hono<AppEnv>, options: GroupOptions = {}): RouteGroup {
  return new RouteGroup(app, options.prefix, options.middleware, options.document)
}
