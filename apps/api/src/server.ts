import { serve } from '@hono/node-server'
import { runMigrations } from '@shadecms/shade/db'
import { createApp } from './app'
import { loadConfig } from './config'
import { registerContentModel } from './content'
import { createRuntime } from './runtime'

/**
 * Entry point. One image, role from SHADE_API_ROLE:
 *   admin  → editors, site build, MCP (keep it off the public internet's hot path)
 *   public → visitor-facing module routes; scale with replicas
 *   all    → both (development, small sites)
 */
async function main(): Promise<void> {
  const config = loadConfig()
  registerContentModel()
  const runtime = createRuntime(config)

  if (config.MIGRATE_ON_START && config.serveAdmin) {
    console.info(`[shade] applying migrations from ${config.MIGRATIONS_DIR}`)
    await runMigrations(runtime.db, config.MIGRATIONS_DIR)
    // Module migrations run while loading the modules.
    await runtime.modules()
  }

  // TODO(10-commerce): on the admin role, start module jobs once the modules are loaded:
  //   startModuleJobs((await runtime.modules()).jobs, () => <system ctx via 'cli'>)
  const app = createApp(runtime)
  const server = serve({ fetch: app.fetch, hostname: config.HOST, port: config.PORT }, (info) => {
    console.info(`[shade] api (${config.SHADE_API_ROLE}) listening on http://${info.address}:${info.port}`)
  })

  // Graceful shutdown: stop accepting connections, fire a pending deploy, close the database pool.
  let closing = false
  const shutdown = (signal: string) => {
    if (closing) return
    closing = true
    console.info(`[shade] ${signal} received, shutting down`)
    server.close(() => {
      runtime.close().then(() => process.exit(0), (error: unknown) => {
        console.error(error)
        process.exit(1)
      })
    })
    setTimeout(() => process.exit(1), 10_000).unref()
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
