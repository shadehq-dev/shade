import type { Actor, Via } from './actor'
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
 */
export function asPlugin<C extends ServiceContext>(ctx: C, plugin: string): C {
  return Object.create(ctx, { plugin: { value: plugin, enumerable: true } }) as C
}
