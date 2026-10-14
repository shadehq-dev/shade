import { createApp, createRuntime, loadConfig, start, type AppEnv, type Config, type Runtime } from '@shadecms/api'
import type { Hono } from 'hono'

/*
 * For now the admin's Nuxt server mounts the API (apps/api), as before. Decision 0033, step 2 removes this: the API
 * serves the admin's built files itself and Nuxt keeps no server code.
 */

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

/** Passes a Nitro request to the Hono app, with the Node request and response as Hono's bindings. */
export async function handleWithHono(event: Parameters<typeof toWebRequest>[0]): Promise<Response | undefined> {
  const shade = useShade()
  await shade.ready
  const response = await shade.app.fetch(toWebRequest(event), { incoming: event.node.req, outgoing: event.node.res })
  // Routes that write to the Node response themselves (MCP) have already answered.
  if (event.node.res.headersSent || event.node.res.writableEnded) return undefined
  return response
}
