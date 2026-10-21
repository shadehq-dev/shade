import { serve } from '@hono/node-server'
import { createApp } from './bootstrap/app'
import { onUnhandledRejection } from './bootstrap/capture'
import { followRestartRequests } from './bootstrap/restart'
import { createRuntime } from './bootstrap/runtime'
import { start } from './bootstrap/start'
import { latestRestartRequest } from '@shadestack/core/services'
import { loadConfig } from './config'
import { loadEnvFiles } from './env-file'

/**
 * The API's own server (decision 0004): parses the environment (exits on invalid configuration), starts up
 * (migrations, plugins, content model, jobs) and only then listens. On SIGTERM or SIGINT it stops taking requests,
 * fires a pending deploy and closes the database pool.
 */
async function main(): Promise<void> {
  loadEnvFiles()
  const config = loadConfig()
  // The worker container role (decision 0002 point 3) is decided but not built: refused before anything starts.
  // TODO: `startBackground(runtime)` (bootstrap/worker.ts) and the `/health`-only app (plugin platform design
  // §4.1, §7.1 PR 6).
  if (config.SHADE_API_ROLE === 'worker') {
    console.error('[shade] SHADE_API_ROLE=worker is not built yet: use admin, public or all')
    process.exit(1)
  }
  // The accessibility check's worker (decision 0013): built next to the server, or its source under tsx.
  const runtime = createRuntime(config, { accessibilityWorker: new URL(import.meta.url.endsWith('.ts') ? './accessibility-worker.ts' : './accessibility-worker.mjs', import.meta.url) })
  // A promise nobody waited for that failed (decision 0019): logged, recorded in the error log (waiting a second at
  // most), then the process stops with exit code 1 as Node's default would, and the container restarts.
  process.on('unhandledRejection', (reason) => {
    void onUnhandledRejection(reason, error => runtime.reportError(error))
  })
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

  // Server packages take effect after a restart (decision 0007). When an admin asks for one, every process
  // that started before the request stops gracefully, and whatever runs the container (a restart policy) starts it
  // again. In development `pnpm dev` would not, so it says what to do instead. The `restart` message makes each
  // process check at once; each also checks every 60 seconds (decision 0003 point 3).
  await followRestartRequests({
    messages: runtime.redis.ports.messages,
    latest: () => latestRestartRequest(runtime.db),
    startedAt: new Date(),
    onRequest: () => {
      if (config.restartOnRequest) shutdown('restart requested')
      else console.info('[shade] a restart was asked for: stop and start pnpm dev to load the server packages')
    }
  }).ready
}

main().catch((error: unknown) => {
  console.error('[shade] start-up failed', error)
  process.exit(1)
})
