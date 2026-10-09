import { runMigrations } from '@shadecms/shade/db'
import type { Hono } from 'hono'
import { createApp } from './app'
import { loadConfig, type Config } from './config'
import { registerContentModel } from './content'
import type { AppEnv } from './http/env'
import { createRuntime, type Runtime } from './runtime'

export interface Shade {
  config: Config
  runtime: Runtime
  app: Hono<AppEnv>
  /** Settles once start-up work (migrations) is done; requests wait for it. */
  ready: Promise<void>
}

let instance: Shade | undefined

/**
 * The process-wide API: configuration (parsed once from the environment), runtime and Hono app. Created on first
 * use by the Nitro plugin (server/plugins/shade.ts) when the server starts.
 */
export function useShade(): Shade {
  if (instance) return instance
  const config = loadConfig()
  const runtime = createRuntime(config)
  const ready = start(runtime)
  instance = { config, runtime, app: createApp(runtime), ready }
  return instance
}

/**
 * Start-up, before the first request is served: core migrations (admin role, MIGRATE_ON_START), then the modules
 * (their own migrations, permissions, blocks, routes), then the content model, which may use module blocks.
 * Module jobs start last, on the admin role.
 */
async function start(runtime: Runtime): Promise<void> {
  const { config } = runtime
  if (config.MIGRATE_ON_START && config.serveAdmin) {
    console.info(`[shade] applying migrations from ${config.MIGRATIONS_DIR}`)
    await runMigrations(runtime.db, config.MIGRATIONS_DIR)
  }
  await runtime.modules()
  registerContentModel()
  await runtime.startJobs()
}

/** Passes a Nitro request to the Hono app, with the Node request and response as Hono's bindings. */
export async function handleWithHono(event: Parameters<typeof toWebRequest>[0]): Promise<Response | undefined> {
  const shade = useShade()
  await shade.ready
  const response = await shade.app.fetch(toWebRequest(event), { incoming: event.node.req, outgoing: event.node.res })
  // Routes that write to the Node response themselves (MCP) have already answered.
  if (event.node.res.headersSent || event.node.res.writableEnded) return undefined
  return response
}
