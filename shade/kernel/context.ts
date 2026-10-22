import { pluginActor, type Actor, type Via } from './actor'
import type { Database } from './db'
import type { HookRunner } from './hooks'
import type { Cache, Counters, DeployTrigger, EmailDriver, Leases, Messages, PaymentProvider, PreviewTokens, StorageDriver, WorkerChecks, WorkQueue } from './ports'
import type { Vault } from './vault'

/**
 * First argument of every core service. Built per request by the API
 * (`defineShadeHandler`), by the CLI scripts, or by the MCP server.
 * Core never reads globals or env: everything it needs comes through here.
 */
export interface ServiceContext {
  db: Database
  /** `null` for anonymous calls (only login, session/token resolution accept that). */
  actor: Actor | null
  via: Via
  storage: StorageDriver
  deploy: DeployTrigger
  /** Module lifecycle hooks. Services call `ctx.hooks.run(ctx, 'onPublish', …)` after commit. */
  hooks: HookRunner
  /** Encrypts stored secrets (plugin settings). Only services that store secrets need it. */
  vault?: Vault
  /**
   * The plugin whose code runs with this context (its routes, hooks, schedules, payment handlers, data sources; decision
   * 0009), set by core when it calls the plugin (`asPlugin`). Its own settings are all `getPluginSettings` gives it.
   * Code can set it on a context of its own making, so what decides what a plugin may do asks `pluginOfContext`.
   */
  plugin?: string
  /** Delivers email instead of the configured driver (tests, local development). */
  mail?: EmailDriver
  /** Takes payments instead of the configured provider (tests, local development). */
  payments?: PaymentProvider
  /** SHADE's public address (`PUBLIC_URL`), for links providers call back (payment webhooks). */
  publicUrl?: string
  /** Where visitors reach `/api/v1/visitor` (SHADE_VISITOR_URL, else PUBLIC_URL), for links in visitor emails. */
  visitorUrl?: string
  /**
   * Base URLs of outside services by name, instead of their defaults: `mollie` (`MOLLIE_API_URL`). Tests point them at
   * a local stand-in.
   */
  providerUrls?: Readonly<Record<string, string>>
  /** Keys plugins may be signed with (`SHADE_TRUSTED_PLUGIN_KEYS`, decision 0007); none when not set. */
  trustedPluginKeys?: readonly { name: string, publicKey: string }[]
  /** Signs and reads preview tokens with the instance's secret (decision 0013); the API sets it. */
  previews?: PreviewTokens
  /**
   * Checks in a worker thread with a time budget (decision 0013): the accessibility check on publish. The API sets it;
   * without it (scripts, tests) a check runs in this thread.
   */
  checks?: WorkerChecks
  /*
   * The ports for work in flight (decision 0003 point 3), made by the API's Redis driver (`apps/api/src/redis/`) or,
   * in tests, `memoryCoordination`. The API sets them. The worker container role's `Scheduler` takes schedules' leases
   * and the background work's status reads the cache (the worker's heartbeat); the queue and rate limits come in their
   * own pull requests (plugin platform design §7.1). Plugins get them through the providers' SDK wrappers, under
   * `plugin:<name>:`, never raw.
   */
  /** Leases: the single-runner lock of schedules and singleton processes. */
  leases?: Leases
  /** The queue's jobs in flight. */
  queue?: WorkQueue
  /** Messages between containers ("re-read"). */
  messages?: Messages
  /** Rate-limit counters. */
  counters?: Counters
  /** A cache of values that can be rebuilt (approval tickets, read models). */
  cache?: Cache
}

/**
 * The contexts core made for a plugin's code, with the plugin each was made for (decision 0008). `ctx.plugin` is
 * only a property: a plugin's code can set it on a context of its own making (`Object.create(ctx, { plugin: … })`,
 * `{ ...ctx, plugin: … }`). What reads the plugin to decide what code may do (`actAsPlugin`, `getPluginSettings`)
 * asks `pluginOfContext` instead, which only knows the contexts `asPlugin` and `asPluginItself` made.
 */
const pluginContexts = new WeakMap<object, string>()

function recorded<C extends ServiceContext>(ctx: C, plugin: string): C {
  pluginContexts.set(ctx, plugin)
  return ctx
}

/**
 * The plugin core made this context for (`asPlugin`, `asPluginItself`), or null when it made none: core's own
 * contexts, and contexts copied or made up by a plugin's code. A context derived from one core made
 * (`Object.create(ctx, { db: { value: tx } })`, as a transaction does) is still that plugin's: the nearest context
 * core made along the prototypes decides, never `ctx.plugin`.
 */
export function pluginOfContext(ctx: object): string | null {
  for (let current: object | null = ctx; current; current = Object.getPrototypeOf(current) as object | null) {
    const plugin = pluginContexts.get(current)
    if (plugin !== undefined) return plugin
  }
  return null
}

/**
 * The context a plugin's code gets: `ctx` with `plugin` set (decision 0009). Without spreading, so lazy parts (storage,
 * deploy) stay lazy. Recorded as made for the plugin (`pluginOfContext`).
 *
 * Another plugin's own actor never carries over (decision 0008): when plugin A's schedule or public route writes an entry,
 * plugin B's hook for it acts as B, with B's `uses`, and is audited as `plugin:B`. An editor's, a token's or the
 * system's actor stays: the hook runs for whoever caused the event, with their own rights.
 */
export function asPlugin<C extends ServiceContext>(ctx: C, plugin: string): C {
  const foreign = ctx.actor?.role === 'plugin' && ctx.actor.plugin !== plugin
  return recorded(Object.create(ctx, {
    plugin: { value: plugin, enumerable: true },
    ...(foreign ? { actor: { value: pluginActor(plugin), enumerable: true } } : {})
  }) as C, plugin)
}

/**
 * The context for a plugin's own work that nobody signed in started (decision 0008): `asPlugin`, acting as the
 * plugin's own actor whatever `ctx` had, so it may do what its `uses` lists and nothing more. Its schedules, its public and
 * visitor routes, its payment handlers (a provider's webhook) and its form submissions. Recorded like `asPlugin`'s.
 */
export function asPluginItself<C extends ServiceContext>(ctx: C, plugin: string): C {
  return recorded(Object.create(ctx, {
    plugin: { value: plugin, enumerable: true },
    actor: { value: pluginActor(plugin), enumerable: true }
  }) as C, plugin)
}

/**
 * The visitor of the request each context was made for, with the plugin whose visitor route it is: the plugin
 * dispatcher records both on the context of a visitor route before the handler runs (decision 0011). What acts for a
 * visitor (`assignVisitorGroup`) asks `requestVisitorOf`, so a job, a public route, a session route or a context a
 * plugin made up never acts as a visitor whose id it merely knows, and another plugin's code in that request (its
 * hooks, called through `asPlugin`) never acts as the visitor of a route that isn't its own.
 */
const visitorContexts = new WeakMap<object, { visitor: string, plugin: string }>()

/**
 * Records `visitorId` as the signed-in visitor of the request `ctx` was made for, on a visitor route of `plugin` (the
 * plugin dispatcher only).
 */
export function bindRequestVisitor<C extends object>(ctx: C, visitorId: string, plugin: string): C {
  visitorContexts.set(ctx, { visitor: visitorId, plugin })
  return ctx
}

/**
 * The signed-in visitor of the request `ctx` was made for, or null: the nearest recorded context along the
 * prototypes decides (`asPlugin` and transactions derive from it), never a property a plugin can set. Only for the
 * plugin whose visitor route it is (`pluginOfContext`): another plugin's hook running in that request gets null.
 */
export function requestVisitorOf(ctx: object): string | null {
  for (let current: object | null = ctx; current; current = Object.getPrototypeOf(current) as object | null) {
    const bound = visitorContexts.get(current)
    if (bound !== undefined) return bound.plugin === pluginOfContext(ctx) ? bound.visitor : null
  }
  return null
}

/**
 * A context derived from `ctx` for the request of `visitor` (decision 0011): what the plugin dispatcher hands a visitor
 * route, for tests (`@shadestack/plugin-sdk/testing`). `ctx` is a context made for the plugin
 * (`pluginContext(ctx, 'shop')`), whose visitor route it stands for; it stays unbound itself.
 */
export function visitorRouteContext<C extends ServiceContext>(ctx: C, visitor: { id: string }): C {
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw new Error('visitorRouteContext needs a context made for a plugin: visitorRouteContext(pluginContext(ctx, name), visitor)')
  return bindRequestVisitor(Object.create(ctx) as C, visitor.id, plugin)
}
