import type { Database } from '@shadecms/db'
import type { Actor, Via } from '@shadecms/schema'
import type { DeployTrigger } from './deploy'
import type { HookRunner } from './hooks'
import type { StorageDriver } from './storage/types'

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
}
