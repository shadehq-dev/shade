import { pluginActor, type Actor, type Via } from './actor'
import type { Database } from './db'
import type { HookRunner } from './hooks'
import type { DeployTrigger, EmailDriver, PaymentProvider, StorageDriver } from './ports'
import type { Vault } from './vault'

/**
 * First argument of every core service. Built per request by the CMS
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
   * The plugin whose code runs with this context (its routes, hooks, jobs, payment handlers, data sources; decision
   * 0050), set by core when it calls the plugin (`asPlugin`). Its own settings are all `getPluginSettings` gives it.
   */
  plugin?: string
  /** Delivers email instead of the configured driver (tests, local development). */
  mail?: EmailDriver
  /** Takes payments instead of the configured provider (tests, local development). */
  payments?: PaymentProvider
  /** The CMS's public address (`PUBLIC_URL`), for links providers call back (payment webhooks). */
  publicUrl?: string
  /** Where visitors reach `/api/v1/visitor` (SHADE_VISITOR_URL, else PUBLIC_URL), for links in visitor emails. */
  visitorUrl?: string
  /**
   * Base URLs of outside services by name, instead of their defaults: `mollie` (`MOLLIE_API_URL`). Tests point them at
   * a local stand-in.
   */
  providerUrls?: Readonly<Record<string, string>>
  /** Keys uploaded plugins may be signed with (`SHADE_TRUSTED_PLUGIN_KEYS`, decision 0040); none when not set. */
  trustedPluginKeys?: readonly { name: string, publicKey: string }[]
}

/**
 * The context a plugin's code gets: `ctx` with `plugin` set (decision 0050). Without spreading, so lazy parts (storage,
 * deploy) stay lazy.
 *
 * Another plugin's own actor never carries over (decision 0055): when plugin A's job or public route writes an entry,
 * plugin B's hook for it acts as B, with B's `uses`, and is audited as `plugin:B`. An editor's, a token's or the
 * system's actor stays: the hook runs for whoever caused the event, with their own rights.
 */
export function asPlugin<C extends ServiceContext>(ctx: C, plugin: string): C {
  const foreign = ctx.actor?.role === 'plugin' && ctx.actor.plugin !== plugin
  return Object.create(ctx, {
    plugin: { value: plugin, enumerable: true },
    ...(foreign ? { actor: { value: pluginActor(plugin), enumerable: true } } : {})
  }) as C
}

/**
 * The context for a plugin's own work that nobody signed in started (decision 0055): `asPlugin`, acting as the
 * plugin's own actor whatever `ctx` had, so it may do what its `uses` lists and nothing more. Its public and visitor
 * routes, and its payment handlers (a provider's webhook).
 */
export function asPluginItself<C extends ServiceContext>(ctx: C, plugin: string): C {
  return Object.create(ctx, {
    plugin: { value: plugin, enumerable: true },
    actor: { value: pluginActor(plugin), enumerable: true }
  }) as C
}
