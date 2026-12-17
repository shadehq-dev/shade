import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import {
  asModule,
  createRebuildTrigger,
  createPreviewTokens,
  createVault,
  follow,
  sharedConnectionLimiter,
  withProcessConnections,
  refreshModuleSwitch,
  refreshInstalledModuleSwitch,
  rootContext,
  type ConnectionStatus,
  type Follower,
  type Messages,
  type RebuildTrigger,
  registerServicePorts,
  type FilesDriver,
  type ServiceContext, useBreakers, useOutboundCounters } from '@shadestack/core/services'
import { createDb, type Database } from '@shadestack/core/db'
import { loadModules, requiredModules, type ShadeModule } from '@shadestack/core/installed'
import type { Config } from '../config.ts'
import { registerPackageImports } from '../installed/package-imports.ts'
import { connectWebSocket } from './websocket-client.ts'
import { createRedisPorts, type RedisPorts } from '../redis/driver.ts'
import type { ModuleEntry } from '../bootstrap/runtime.ts'
import { createFilesFor } from '../bootstrap/files.ts'
import { configureCoreLocales, configureLog, log, newRequestId, runWithRequestId } from '@shadestack/core/services'

/*
 * The worker thread entry of a module's process (decision 0013 point 12; module platform design §4.4), built next to
 * `task-thread.mjs` (scripts/build.mjs). The supervisor's thread factory (threads/thread-factory.ts) starts one per
 * process, on the worker container role only. `config.ts` stays the only reader of the environment: the thread gets
 * its config values in `workerData`, and no environment at all.
 *
 * It registers the module module hooks, imports the process's module and the modules it requires from those the worker
 * loaded at start, and loads them as the worker did (actions, the module actor's `uses`, collections, hooks; no
 * migrations), finds the process, and runs it with a context of its own: the module's own actor (`asModule`),
 * its own small database pool (2 connections), and Redis: its messages keep the module and module switches current,
 * and its ports connect when first used. It posts 'ready', then a heartbeat every 5 seconds while the process runs;
 * 'stop' from the supervisor aborts the process's signal. A process that throws, or returns before it was stopped,
 * ends the thread with code 1 and its error; one that returns after the stop, with code 0. Hooks fired by what a process does reach the modules loaded in
 * its thread; untrusted modules' sandbox stays in the worker's main thread, so their hooks don't hear it.
 */

/** What the supervisor's thread factory passes a thread (`workerData`). */
export interface ProcessThreadData {
  plugin: string
  process: string
  /** A singleton's lease token (`ctx.leaseToken`); null for a process on every worker. */
  leaseToken: number | null
  /** The worker's config, with the thread's own database pool (`DATABASE_POOL_MAX` 2). */
  config: Config
  /** The trusted modules the worker loaded at start, in its order: each thread loads the same. */
  plugins: readonly ModuleEntry[]
  /** Where server packages are unpacked: the module hooks give them the API's own SDK, zod and drizzle. */
  packageRoots: readonly string[]
  /** The module's count of open connections, shared by the threads of its processes: one slot of the buffer per thread (decision 0014 point 13.3); null in tests. */
  connectionSlots: { buffer: SharedArrayBuffer, slot: number } | null
}

/** Messages a thread posts to the supervisor. */
export type ProcessThreadMessage = { type: 'heartbeat' } | { type: 'ready' } | { type: 'connections', connections: ConnectionStatus[] } | { type: 'error', error: string }

/** Messages the supervisor posts to a thread. */
export type ProcessThreadCommand = { type: 'stop' }

/** How often a running process's thread says it is alive. */
export const THREAD_HEARTBEAT_MS = 5_000

/** What the thread reports of an error: its name and message, never a stack the status would keep. */
function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name === 'Error' ? '' : `${error.name}: `}${error.message}` : String(error)
}

/**
 * Runs the process in this thread until `stop` aborts or it ends; resolves to the thread's exit code. Errors are
 * posted (`error`) before it resolves. `given.db`: a database to use instead of its own pool; `given.messages`: the
 * messages port the switches are followed on, instead of Redis's (tests).
 */
export async function runProcessThread(data: ProcessThreadData, post: (message: ProcessThreadMessage) => void, stop: AbortSignal, given: { db?: Database, messages?: Messages } = {}): Promise<number> {
  const { config } = data
  // This thread's lines are written like the worker's own (decision 0018 point 11.2); a process has a request id of its own (point 1).
  configureLog({ role: config.SHADE_API_ROLE, format: config.SHADE_LOG_FORMAT })
  configureCoreLocales(config.LOCALES_DIR)
  const requestId = newRequestId()
  // Its own pool (tests give theirs, which they close themselves).
  const db = given.db ?? createDb(config.DATABASE_URL, { max: config.DATABASE_POOL_MAX })
  let redis: RedisPorts | undefined
  let rebuild: RebuildTrigger | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let closeConnections: (() => Promise<void>) | undefined
  let switches: Follower | undefined
  const redisPorts = () => {
    redis ??= createRedisPorts(config.REDIS_URL, { prefix: config.REDIS_PREFIX, name: `shade-process-${data.plugin}`, onError: () => {} })
    return redis.ports
  }
  // A module's calls out from its process share the instance's breakers (decision 0018 point 13), connecting when first used.
  useBreakers({
    admit: (key, probeMs) => redisPorts().breakers.admit(key, probeMs),
    record: (key, outcome) => redisPorts().breakers.record(key, outcome),
    list: () => redisPorts().breakers.list(),
    reset: key => redisPorts().breakers.reset(key)
  })
  useOutboundCounters({
    hit: (key, window) => redisPorts().counters.hit(key, window),
    peek: key => redisPorts().counters.peek(key),
    reset: key => redisPorts().counters.reset(key),
    keys: prefix => redisPorts().counters.keys(prefix)
  })
  try {
    // The module and the modules it requires, as the worker loaded them: its actor gets exactly its `uses`, the
    // collections it may use are there, and their subscriptions hear what it does. Not the whole catalog: each thread
    // keeps to its own heap limit (SHADE's server code alone takes about 30 MB of it).
    if (data.packageRoots.length) registerPackageImports(data.packageRoots)
    const entries = new Map(data.plugins.map(entry => [entry.name, entry]))
    const plugins: ShadeModule[] = []
    for (const queue = [data.plugin]; queue.length;) {
      const name = queue.shift()!
      if (plugins.some(plugin => plugin.name === name)) continue
      const entry = entries.get(name)
      if (!entry) throw new Error(`The ${name} module is not among the modules this worker loaded`)
      const plugin = ((await import(pathToFileURL(entry.entry).href)) as { default?: ShadeModule }).default
      if (!plugin || plugin.name !== name) throw new Error(`${entry.entry} is not the ${name} module`)
      plugins.push(plugin)
      queue.push(...Object.keys(requiredModules(plugin)))
    }
    const loaded = await loadModules(plugins, {
      db,
      migrate: false,
      moduleDirs: Object.fromEntries(data.plugins.map(({ name, dir }) => [name, dir]))
    })
    await refreshInstalledModuleSwitch({ db })
    await refreshModuleSwitch(db)
    // A process runs for days: the switches follow the admin's changes as the worker's do (the `packages` and
    // `modules` messages, and the 60-second safety re-read), so hooks fired here stop reaching a module switched off.
    switches = follow({
      messages: given.messages ?? redisPorts().messages,
      channels: ['packages', 'modules'],
      reread: async () => {
        await refreshInstalledModuleSwitch({ db })
        await refreshModuleSwitch(db)
      },
      onError: error => log.warn('could not re-read which plugins and modules are on', { error })
    })
    const plugin = loaded.plugins.find(candidate => candidate.name === data.plugin)
    const found = plugin?.processes?.find(candidate => candidate.name === data.process)
    if (!found) throw new Error(`The ${data.plugin} plugin has no process named ${data.process}`)

    const vault = createVault(config.APP_SECRET, 'shade:plugin-settings', config.APP_SECRET_PREVIOUS)
    let files: FilesDriver | undefined
    const system: ServiceContext = rootContext(db, `process ${data.plugin}:${data.process}`, {
      requestId,
      vault,
      apiUrl: config.apiUrl,
      adminUrl: config.adminUrl,
      accountUrl: config.accountUrl,
      providerUrls: config.providerUrls,
      internalSmtp: config.SHADE_SMTP_ALLOW_INTERNAL,
      teamOidcRequired: config.oidc?.required ?? false,
      trustedModuleKeys: config.trustedModuleKeys,
      releaseKeys: config.releaseKeys,
      get leases() {
        return redisPorts().leases
      },
      get queue() {
        return redisPorts().queue
      },
      get messages() {
        return redisPorts().messages
      },
      get counters() {
        return redisPorts().counters
      },
      get cache() {
        return redisPorts().cache
      },
      ...(data.leaseToken === null ? {} : { leaseToken: data.leaseToken })
    })
    // The service ports, registered with the kernel for this thread (RS10f): the context names no module, the
    // registry holds the ports. The drivers stay lazy: the rebuild trigger's lease opens the Redis ports.
    registerServicePorts({
      get files() {
        files ??= createFilesFor(config)
        return files
      },
      get rebuild() {
        rebuild ??= createRebuildTrigger({ db, debounceMs: config.REBUILD_DEBOUNCE_MS, maxWaitMs: config.REBUILD_MAX_WAIT_MS, context: () => system })
        return rebuild
      },
      previews: createPreviewTokens(config.APP_SECRET, config.APP_SECRET_PREVIOUS)
    })
    // The module's own actor: what its `uses` lists, nothing more (decision 0011).
    // Only this context has connections (decision 0014 point 13): they are the module's own, never inherited by other modules' subscriptions.
    const withConnections = withProcessConnections(asModule(system, data.plugin), {
      ...(data.connectionSlots ? { limiter: sharedConnectionLimiter(new Int32Array(data.connectionSlots.buffer), data.connectionSlots.slot) } : {}),
      webSocket: connectWebSocket,
      onChange: connections => post({ type: 'connections', connections })
    })
    const ctx = withConnections.ctx
    closeConnections = withConnections.closeAll
    // They close as soon as the stop is asked for, so the process has its whole grace to end.
    stop.addEventListener('abort', () => void closeConnections?.().catch(() => {}), { once: true })

    if (stop.aborted) return 0
    post({ type: 'ready' })
    heartbeat = setInterval(() => post({ type: 'heartbeat' }), THREAD_HEARTBEAT_MS)
    await runWithRequestId(requestId, () => found.run(ctx, stop))
    if (!stop.aborted) {
      post({ type: 'error', error: 'The process ended by itself: a process runs until it is stopped' })
      return 1
    }
    return 0
  } catch (error) {
    // Thrown after the stop is the process ending as it was asked to.
    if (stop.aborted && (error as { name?: unknown })?.name === 'AbortError') return 0
    post({ type: 'error', error: errorText(error) })
    return 1
  } finally {
    if (heartbeat) clearInterval(heartbeat)
    await switches?.stop().catch(() => {})
    await closeConnections?.().catch(() => {})
    await rebuild?.flush().catch(() => {})
    await redis?.close().catch(() => {})
    if (!given.db) await db.$client.end({ timeout: 5 }).catch(() => {})
  }
}

// Started by the supervisor's thread factory: runs, then ends the thread with the process's exit code.
if (!isMainThread && parentPort && (workerData as Partial<ProcessThreadData> | null)?.process) {
  const port = parentPort
  const stop = new AbortController()
  port.on('message', (command: ProcessThreadCommand) => {
    if (command?.type === 'stop') stop.abort()
  })
  const code = await runProcessThread(workerData as ProcessThreadData, message => port.postMessage(message), stop.signal)
  process.exit(code)
}
