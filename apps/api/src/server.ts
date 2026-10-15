import { serve } from '@hono/node-server'
import { createApp } from './bootstrap/app'
import { createRuntime } from './bootstrap/runtime'
import { start } from './bootstrap/start'
import { loadConfig, loadDevEnvFile } from './config'

/**
 * The API's own server (decision 0033): parses the environment (exits on invalid configuration), starts up
 * (migrations, plugins, content model, jobs) and only then listens. On SIGTERM or SIGINT it stops taking requests,
 * fires a pending deploy and closes the database pool.
 */
async function main(): Promise<void> {
  loadDevEnvFile()
  const config = loadConfig()
  const runtime = createRuntime(config)
  await start(runtime)
  const app = createApp(runtime)

  const server = serve({ fetch: app.fetch, port: config.PORT, hostname: config.HOST }, (info) => {
    console.info(`[shade] api role ${config.SHADE_API_ROLE}, listening on http://${config.HOST}:${info.port}`)
  })

  let closing = false
  const shutdown = (signal: string) => {
    if (closing) return
    closing = true
    console.info(`[shade] ${signal}: shutting down`)
    server.close()
    runtime.close().then(() => process.exit(0), (error: unknown) => {
      console.error('[shade] shutdown failed', error)
      process.exit(1)
    })
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

main().catch((error: unknown) => {
  console.error('[shade] start-up failed', error)
  process.exit(1)
})
