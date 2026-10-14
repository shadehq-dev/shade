import type { Database } from './db'
import type { Actor, Via } from '../features/users/shared/auth'
import type { DeployTrigger } from '../features/publishing/server/deploy'
import type { HookRunner } from './hooks'
import type { StorageDriver } from '../features/media/server/storage/types'
import type { Vault } from './vault'
import type { EmailDriver } from '../features/email/server/drivers/types'
import type { PaymentProvider } from '../features/payments/server/providers/types'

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
  /** Module lifecycle hooks (phase 07). Services call `ctx.hooks.run(ctx, 'onPublish', …)` after commit. */
  hooks: HookRunner
  /** Encrypts stored secrets (plugin settings). Only services that store secrets need it. */
  vault?: Vault
  /** Delivers email instead of the configured driver (tests, local development). */
  mail?: EmailDriver
  /** Takes payments instead of the configured provider (tests, local development). */
  payments?: PaymentProvider
  /** The CMS's public address (`PUBLIC_URL`), for links providers call back (payment webhooks). */
  publicUrl?: string
  /** Where visitors reach `/api/visitor` (SHADE_VISITOR_URL, else PUBLIC_URL), for links in visitor emails. */
  visitorUrl?: string
  /** Mollie's API address (`MOLLIE_API_URL`); its default otherwise. Changed for tests (a local stand-in). */
  mollieApiUrl?: string
  /** Keys uploaded plugins may be signed with (`SHADE_TRUSTED_PLUGIN_KEYS`, decision 0040); none when not set. */
  trustedPluginKeys?: readonly { name: string, publicKey: string }[]
}
