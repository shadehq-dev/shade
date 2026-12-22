import { createApp } from './bootstrap/app.ts'
import { onUnhandledRejection } from './bootstrap/capture.ts'
import { followRestartRequests } from './bootstrap/restart.ts'
import { createShutdown } from './bootstrap/shutdown.ts'
import { createRuntime } from './bootstrap/runtime.ts'
import { createListeners } from './bootstrap/listen.ts'
import { start } from './bootstrap/start.ts'
import { startUp } from './bootstrap/start-up.ts'
import { startRoleWork } from './bootstrap/worker.ts'
import { endRealtimeStreams } from './http/realtime.ts'
import { attachSockets, endSockets } from './http/sockets.ts'
import { configureCoreLocales, configureLog, latestRestartRequest, log, metrics, setLimits } from '@shadestack/core/services'
import { onMaintenanceChange, setMaintenanceForced } from '@shadestack/core/installed'
import { loadConfig } from './config.ts'
import { loadEnvFiles } from './env-file.ts'
import { registerCollectors } from './metrics/collectors.ts'
import { startMetricsServer, type MetricsServer } from './metrics/server.ts'
import { startTelemetry } from './telemetry/start.ts'

/**
 * The API's own server (decision 0003): parses the environment (exits on invalid configuration), starts up
 * (migrations, modules, content model), starts the background work on the `worker` and `all` container roles
 * (bootstrap/worker.ts: the schedules, the modules' processes and the heartbeat; decision 0004 point 3) and only then
 * listens. The `admin` container role instead watches for a worker's heartbeat. It listens before start-up is done (only
 * the health checks answer until then), unless SHADE_HEALTH_PORT is set: the health checks then have a port of their
 * own and the API's port opens once the container is ready. On SIGTERM
 * or SIGINT the shutdown (bootstrap/shutdown.ts) turns readiness down, lets requests in flight and the role's
 * background work end within the role's stop deadline (`SHADE_STOP_GRACE_MS`) after a drain delay (`SHADE_DRAIN_DELAY_MS`), fires a pending rebuild and closes Redis and the database pool.
 */
async function main(): Promise<void> {
  loadEnvFiles()
  const config = loadConfig()
  // SHADE_MAINTENANCE=true (decision 0004 point 14.1): this container is in maintenance whatever the switch says.
  setMaintenanceForced(config.SHADE_MAINTENANCE)
  // SHADE_TEST_ENTITIES=1 (the browser tests' servers only): the record entity of core's tests, registered before the
  // app is built so its generated routes mount with the rest.
  if (config.testEntities) (await import('./testing/test-entities.ts')).registerTestEntities()
  // The operator's usage limits (decision 0004 point 15): from the environment only.
  setLimits(config.limits)
  // Every line from here on is a JSON object with this container's role (decision 0018 point 11.2).
  configureLog({ role: config.SHADE_API_ROLE, format: config.SHADE_LOG_FORMAT })
  configureCoreLocales(config.LOCALES_DIR)
  // Spans and log records over OpenTelemetry, only when an exporter is set (decision 0018 point 11.3).
  const telemetry = await startTelemetry(config)
  // Trusted modules' thread tasks (decision 0013 point 21): their entry is built next to the server, or its source in development.
  const runtime = createRuntime(config, { taskThread: new URL(import.meta.url.endsWith('.ts') ? './threads/task-thread.ts' : './task-thread.mjs', import.meta.url) })
  // A promise nobody waited for that failed (decision 0018): logged, recorded in the error log (waiting a second at
  // most), then the process stops with exit code 1 as Node's default would, and the container restarts.
  process.on('unhandledRejection', (reason) => {
    void onUnhandledRejection(reason, error => runtime.reportError(error))
  })
  // The server listens before start-up is done: until then it answers only `/health` (not ready) and `/health/live`,
  // so a container waiting for the dash container's migrations says so (decision 0004 point 13.2; app.ts holds the other routes back).
  runtime.lifecycle.starting = true
  const app = createApp(runtime)

  // Every container role listens here, with keep-alive and headers timeouts above a proxy's. While the container stops
  // its answers carry `Connection: close`, so a proxy holds no connection when the listener closes. With
  // SHADE_HEALTH_PORT the health checks have a port of their own from the start and the API's port opens only when the
  // container is ready (bootstrap/listen.ts; decision 0004 point 13.4).
  const listeners = createListeners(app.fetch, {
    port: config.PORT,
    hostname: config.HOST,
    keepAliveTimeoutMs: config.KEEP_ALIVE_TIMEOUT_MS,
    healthPort: config.healthPort,
    draining: () => runtime.lifecycle.stopping,
    stopping: () => runtime.lifecycle.stopping,
    onListening: (name, info) => log.info(name === 'api' ? 'listening' : 'health checks listening', { port: info.port })
  })
  const { server } = listeners

  // Modules' two-way connections with visitors (decision 0014 point 15), where visitors are served.
  if (config.servePublic) attachSockets(server, app, runtime)

  // The Prometheus endpoint on a port of its own, when the operator set one (decision 0018 point 11.4); it stops with the rest.
  // Not with SHADE_MAINTENANCE=true: its collectors read the database.
  let metricsServer: MetricsServer | undefined
  let unregisterCollectors = () => {}
  if (config.metrics && !config.SHADE_MAINTENANCE) {
    metrics.setConstantLabels({ role: config.SHADE_API_ROLE })
    unregisterCollectors = registerCollectors(runtime)
    metricsServer = await startMetricsServer({
      port: config.metrics.port,
      hostname: config.HOST,
      token: config.metrics.token,
      registry: metrics,
      onCollectorError: (collector, error) => log.warn('a metrics collector failed', { collector, error })
    })
    log.info('metrics listening', { port: config.metrics.port })
  }

  // One shutdown for every role (bootstrap/shutdown.ts; decision 0004 point 13.3).
  let stopRoleWork = async () => {}
  const shutdown = createShutdown({
    lifecycle: runtime.lifecycle,
    server,
    // Open realtime streams and sockets end so pages reconnect on another container.
    endRealtimeStreams: () => {
      endRealtimeStreams()
      endSockets()
    },
    stopRoleWork: () => stopRoleWork(),
    // The runtime's last work is traced too, so the exporters go last.
    closeRuntime: async () => {
      unregisterCollectors()
      await metricsServer?.stop()
      await runtime.close()
      await telemetry?.stop()
      // The health port answers (503) to the end.
      listeners.closeHealth()
    },
    graceMs: config.stopGraceMs,
    drainMs: config.drainDelayMs,
    exit: code => process.exit(code)
  })
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))

  // Maintenance mode going on ends open realtime streams and sockets with a `reconnect` (decision 0004 point 14.2); new ones are refused.
  onMaintenanceChange((on) => {
    if (!on) return
    endRealtimeStreams()
    endSockets()
  })

  // SHADE_MAINTENANCE=true skips start-up: no database, no Redis, no modules (decision 0004 point 14.1). The health checks
  // answer and everything else is refused, until the container starts again without it.
  if (config.SHADE_MAINTENANCE) {
    runtime.lifecycle.starting = false
    listeners.open()
    log.warn('SHADE_MAINTENANCE is set: start-up is skipped and every request but the health checks answers 503. Start the container again without it to serve.')
    return
  }

  // Server packages take effect after a restart (decision 0011). When an admin asks for one, every process
  // that started before the request stops gracefully, and whatever runs the container (a restart policy) starts it
  // again. In development `pnpm dev` would not, so it says what to do instead. The `restart` message makes each
  // process check at once; each also checks every 60 seconds (decision 0007 point 3).
  const startup = startUp({
    start: () => start(runtime),
    // Background work runs on the worker container role (and `all`, the small profile's) only, with no fallback on `admin`,
    // which says in the error log and on every screen when no worker answers (decision 0004 point 3).
    // Modules' processes run in worker threads from this entry, beside the server (decision 0013 point 12).
    startRoleWork: () => startRoleWork(runtime, { processThread: new URL(import.meta.url.endsWith('.ts') ? './threads/process-thread.ts' : './process-thread.mjs', import.meta.url) }),
    started: () => {
      runtime.lifecycle.starting = false
      listeners.open()
      // Better Auth is imported on first use, not before listening (core's auth-loader.ts); the roles that sign people
      // in load it now, so the first sign-in doesn't wait for it. A failure shows on that request instead.
      if (config.serveDash) runtime.auth.catch(() => {})
      if (config.servePublic) runtime.accountAuth.catch(() => {})
    },
    followRestarts: since => followRestartRequests({
      messages: runtime.redis.ports.messages,
      latest: () => latestRestartRequest(runtime),
      startedAt: since,
      onRequest: () => {
        if (config.restartOnRequest) shutdown('restart requested')
        else log.info('a restart was asked for: stop and start pnpm dev to load the server packages')
      }
    }).ready,
    stopping: () => runtime.lifecycle.stopping
  })
  // The shutdown stops the role's work, after it has started when the signal comes while it still starts. A stop during
  // start-up (a signal while it waits for migrations) closes what start-up was using: not a failure (start-up.ts).
  stopRoleWork = startup.stopRoleWork
  await startup.done
}

main().catch((error: unknown) => {
  log.error('start-up failed', { error })
  process.exit(1)
})
