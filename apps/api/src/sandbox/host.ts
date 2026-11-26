import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve, type ServerType } from '@hono/node-server'
import type { BridgeContext, SandboxCaller, SandboxRouteRequest } from '@shadestack/core/services'
import { createBridge } from './bridge.ts'
import { GATE_SOURCE, INBOUND_SOURCE, SHADE_MODULE_SOURCE } from './workers.ts'
import { loggerFor, readCapped } from '@shadestack/core/services'

/*
 * The sandbox for untrusted plugins (decision 0011): one workerd child process per plugin that is on, its worker
 * on its own port on 127.0.0.1 behind its own gate worker that leads only to the bridge. Each process has a capped V8
 * heap, and a watchdog stops a plugin whose process uses too much CPU or memory over time. `sync` brings the
 * processes in line with the installed plugins (restarting a plugin whose code changed); `route` and `event` call into
 * a plugin, with a time limit.
 */

const CALL_TIMEOUT_MS = 10_000
const START_TIMEOUT_MS = 20_000
/** A reload of the untrusted plugins slower than this is logged with where the time went. */
export const SLOW_RELOAD_MS = 2_000
/** How often the watchdog samples, and over how many samples it averages CPU (a minute at the default interval). */
const WATCH_INTERVAL_MS = 5_000
const WATCH_WINDOW = 12

export interface SandboxPlugin {
  name: string
  code: string
}

/** Where a `sync` spent its time, in milliseconds: behind earlier syncs, stopping processes, starting each plugin. */
export interface SyncTiming {
  queuedMs: number
  stopMs: number
  startMs: Record<string, number>
}

/** What a process used so far: CPU time in milliseconds, resident memory in bytes. */
export interface ProcessUsage {
  cpuMs: number
  rssBytes: number
}

/** Reads a process's usage; null where that is not possible (then the watchdog does nothing). */
export type UsageSampler = (pid: number) => ProcessUsage | null

/** Linux: `/proc/<pid>/stat` (utime and stime, in clock ticks of 1/100 s) and `/proc/<pid>/status` (VmRSS). */
export const procSampler: UsageSampler = (pid) => {
  if (process.platform !== 'linux') return null
  try {
    // The command name (field 2) may hold spaces: count the fields after its closing parenthesis.
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const ticks = Number(fields[11]) + Number(fields[12])
    const rss = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))
    return { cpuMs: ticks * 10, rssBytes: rss ? Number(rss[1]) * 1024 : 0 }
  } catch {
    return null
  }
}

export interface SandboxLimits {
  /** V8 heap per plugin process, in MB. Resident memory over twice this stops the plugin. */
  memoryMb: number
  /** Average CPU over the watchdog's window, in percent of one core. */
  cpuPercent: number
}

export interface SandboxOptions {
  /** For tests: the bridge's outgoing connection, given the checked address. */
  fetch?: typeof fetch
  /** For tests: the bridge's resolver of host names. */
  resolve?: (host: string) => Promise<string[]>
  limits?: SandboxLimits
  /** The workerd binary to start (`SHADE_WORKERD_PATH`); the npm package's own when not given. */
  workerdPath?: string
  /** Called after the watchdog stopped a plugin, with the reason; the runtime switches it off. */
  onLimit?: (plugin: string, reason: string) => void | Promise<void>
  /** A plugin's process stopped by itself (it crashed): the error log records it (decision 0018). */
  onCrash?: (plugin: string, code: number | null) => void
  sampler?: UsageSampler
  watchIntervalMs?: number
}

interface Running {
  name: string
  code: string
  port: number
  token: string
  /** What the inbound worker asks of every request to the plugin. */
  inbound: string
  process: ChildProcess
  dir: string
  samples: { at: number, cpuMs: number }[]
  /** Whether it answered once (`waitUntilUp`): only then is a stop by itself a crash. */
  up: boolean
}

const DEFAULT_LIMITS: SandboxLimits = { memoryMb: 128, cpuPercent: 50 }

/** How long a plugin's process gets to end after SIGTERM, and then after SIGKILL. */
const STOP_GRACE_MS = 3000

/** A free port on 127.0.0.1 (taken by workerd right after; a clash makes workerd fail to start, and the next sync tries again). */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}

/**
 * workerd's configuration (Cap'n Proto text) for one plugin: its worker, its gate, its socket behind the inbound
 * worker; the bridge outside. `memoryMb` caps the V8 heap of the process.
 */
export function configOf(bridgePort: number, plugin: { name: string, port: number, token: string, inbound: string }, compatibilityDate: string, memoryMb: number): string {
  return `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    (name = "plugin", worker = .plugin),
    (name = "gate", worker = .gate),
    (name = "inbound", worker = .inbound),
    (name = "bridge", external = (address = "127.0.0.1:${bridgePort}", http = ())),
  ],
  sockets = [
    (name = "${plugin.name}", address = "127.0.0.1:${plugin.port}", http = (), service = "inbound"),
  ],
  v8Flags = [ "--max-old-space-size=${Math.max(16, Math.floor(memoryMb))}" ],
);
const plugin :Workerd.Worker = (
  modules = [
    (name = "plugin.js", esModule = embed "plugin.js"),
    (name = "shade", esModule = embed "shade.js"),
  ],
  compatibilityDate = "${compatibilityDate}",
  bindings = [ (name = "SHADE", service = "gate") ],
  globalOutbound = "gate",
);
const gate :Workerd.Worker = (
  modules = [ (name = "gate.js", esModule = embed "gate.js") ],
  compatibilityDate = "${compatibilityDate}",
  bindings = [ (name = "BRIDGE", service = "bridge"), (name = "TOKEN", text = "${plugin.token}") ],
  globalOutbound = "bridge",
);
const inbound :Workerd.Worker = (
  modules = [ (name = "inbound.js", esModule = embed "inbound.js") ],
  compatibilityDate = "${compatibilityDate}",
  bindings = [ (name = "PLUGIN", service = "plugin"), (name = "SECRET", text = "${plugin.inbound}") ],
);
`
}

/**
 * The log line for a reload of the untrusted plugins that took longer than `SLOW_RELOAD_MS` (`action`: what caused
 * it), with each step's time, slowest first; null when it was quick. So a switch that hangs says where it waited.
 */
export function slowReloadWarning(action: string, steps: Readonly<Record<string, number>>, thresholdMs = SLOW_RELOAD_MS): string | null {
  const total = Object.values(steps).reduce((sum, ms) => sum + ms, 0)
  if (total <= thresholdMs) return null
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`
  const parts = Object.entries(steps).filter(([, ms]) => ms > 0).sort(([, a], [, b]) => b - a).map(([step, ms]) => `${step} ${seconds(ms)}`)
  return `[sandbox] ${action} took ${seconds(total)}: ${parts.join(', ')}`
}

/** Why a process is over its limits, from its samples; null when it is not. */
export function overLimit(samples: readonly { at: number, cpuMs: number }[], rssBytes: number, limits: SandboxLimits, window = WATCH_WINDOW): string | null {
  if (rssBytes > limits.memoryMb * 2 * 1024 * 1024) return `it used more than ${limits.memoryMb * 2} MB of memory`
  if (samples.length < window) return null
  const first = samples[samples.length - window]!
  const last = samples[samples.length - 1]!
  const percent = ((last.cpuMs - first.cpuMs) / Math.max(1, last.at - first.at)) * 100
  return percent > limits.cpuPercent ? `it used ${Math.round(percent)}% CPU for a minute (the limit is ${limits.cpuPercent}%)` : null
}

export class SandboxHost implements SandboxCaller {
  private bridge: ServerType | undefined
  private bridgePort = 0
  private running = new Map<string, Running>()
  /**
   * The code of each plugin that crashed after it was up: it is not started again until its code changes, or it is
   * switched off and on (decision 0011), so a plugin that always crashes is not respawned at every re-read.
   */
  private crashed = new Map<string, string>()
  /** Plugins whose last start failed: logged once until one succeeds (each sync tries again). */
  private failingStarts = new Set<string>()
  private syncing: Promise<unknown> = Promise.resolve()
  private watchdog: NodeJS.Timeout | undefined
  private readonly limits: SandboxLimits
  private readonly ctx: BridgeContext
  private readonly options: SandboxOptions

  constructor(ctx: BridgeContext, options: SandboxOptions = {}) {
    this.ctx = ctx
    this.options = options
    this.limits = options.limits ?? DEFAULT_LIMITS
  }

  /** The plugins running now, by name. */
  get plugins(): string[] {
    return [...this.running.keys()]
  }

  /** The process id per running plugin. */
  get pids(): Record<string, number | undefined> {
    return Object.fromEntries([...this.running.values()].map(plugin => [plugin.name, plugin.process.pid]))
  }

  /**
   * Runs exactly these plugins (those that are on); nothing when the list is empty. Calls are queued, one at a time;
   * the answer says where the time went.
   */
  sync(plugins: readonly SandboxPlugin[]): Promise<SyncTiming> {
    const queuedAt = Date.now()
    const run = async (): Promise<SyncTiming> => {
      const queuedMs = Date.now() - queuedAt
      return { queuedMs, ...await this.apply(plugins) }
    }
    const synced = this.syncing.then(run, run)
    this.syncing = synced
    return synced
  }

  private async apply(plugins: readonly SandboxPlugin[]): Promise<Omit<SyncTiming, 'queuedMs'>> {
    const wanted = new Map(plugins.map(plugin => [plugin.name, plugin.code]))
    // A change (new code, or switched off) gives a crashed plugin another try.
    for (const [name, code] of this.crashed) if (wanted.get(name) !== code) this.crashed.delete(name)
    for (const name of this.failingStarts) if (!wanted.has(name)) this.failingStarts.delete(name)
    const stopping = Date.now()
    for (const running of [...this.running.values()]) {
      if (wanted.get(running.name) !== running.code) await this.stopOne(running)
    }
    const stopMs = Date.now() - stopping
    const startMs: Record<string, number> = {}
    const starting = plugins.filter(plugin => !this.running.has(plugin.name) && this.crashed.get(plugin.name) !== plugin.code)
    if (starting.length) await this.startBridge()
    for (const plugin of starting) {
      const at = Date.now()
      try {
        await this.startOne(plugin)
        this.failingStarts.delete(plugin.name)
      } catch (error) {
        // Not left registered: the next sync starts it again (a plugin in the map counts as running). Said once until
        // a start works.
        if (!this.failingStarts.has(plugin.name)) loggerFor(plugin.name).error('could not start the plugin in the sandbox; trying again at the next re-read', { error })
        this.failingStarts.add(plugin.name)
      }
      startMs[plugin.name] = Date.now() - at
    }
    this.watch()
    return { stopMs, startMs }
  }

  private async startOne(plugin: SandboxPlugin): Promise<void> {
    const require = createRequire(import.meta.url)
    const workerd = require('workerd') as { default: string, compatibilityDate: string }
    const dir = mkdtempSync(join(tmpdir(), `shade-sandbox-${plugin.name}-`))
    const port = await freePort()
    const token = randomBytes(24).toString('base64url')
    const inbound = randomBytes(24).toString('base64url')
    writeFileSync(join(dir, 'plugin.js'), plugin.code)
    writeFileSync(join(dir, 'gate.js'), GATE_SOURCE)
    writeFileSync(join(dir, 'inbound.js'), INBOUND_SOURCE)
    writeFileSync(join(dir, 'shade.js'), SHADE_MODULE_SOURCE)
    writeFileSync(join(dir, 'config.capnp'), configOf(this.bridgePort, { name: plugin.name, port, token, inbound }, workerd.compatibilityDate, this.limits.memoryMb))

    const child = spawn(this.options.workerdPath || workerd.default, ['serve', join(dir, 'config.capnp')], { stdio: ['ignore', 'pipe', 'pipe'], env: sandboxEnv(process.env) })
    const pluginLog = loggerFor(plugin.name)
    const output = (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) if (line.trim()) pluginLog.info(line)
    }
    child.stdout?.on('data', output)
    child.stderr?.on('data', output)
    const running: Running = { name: plugin.name, code: plugin.code, port, token, inbound, process: child, dir, samples: [], up: false }
    const gone = (code: number | null, why: string) => {
      if (this.running.get(plugin.name) !== running) return
      this.running.delete(plugin.name)
      rmSync(dir, { recursive: true, force: true })
      // Before it answered, it is a failed start: `waitUntilUp` throws and the sync reports it.
      if (!running.up) return
      loggerFor(plugin.name).error(`${why}; the plugin is unavailable until its code changes or it is switched off and on`)
      this.crashed.set(plugin.name, plugin.code)
      this.options.onCrash?.(plugin.name, code)
    }
    child.on('exit', code => gone(code, `stopped (${code})`))
    // Without this listener an error starting workerd (a missing binary) would be thrown at the whole API.
    child.on('error', error => gone(null, `could not start (${error.message})`))
    this.running.set(plugin.name, running)
    try {
      await this.waitUntilUp(running)
      running.up = true
    } catch (error) {
      // A process that never answered is stopped, not kept as if it ran.
      if (this.running.get(plugin.name) === running) await this.stopOne(running)
      throw error
    }
  }

  private async waitUntilUp(running: Running): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS
    for (;;) {
      try {
        await fetch(`http://127.0.0.1:${running.port}/__shade/ready`, { headers: { 'x-shade-inbound': running.inbound }, signal: AbortSignal.timeout(1000) })
        return
      } catch {
        if (this.running.get(running.name) !== running || Date.now() > deadline) throw new Error(`[sandbox] the ${running.name} plugin did not start`)
        await new Promise(resolve => setTimeout(resolve, 150))
      }
    }
  }

  private async startBridge(): Promise<void> {
    if (this.bridge) return
    const tokens = () => new Map([...this.running.values()].map(plugin => [plugin.token, plugin.name]))
    const app = createBridge({ ctx: this.ctx, tokens, ...(this.options.fetch ? { fetch: this.options.fetch } : {}), ...(this.options.resolve ? { resolve: this.options.resolve } : {}) })
    await new Promise<void>((resolve) => {
      this.bridge = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) => {
        this.bridgePort = info.port
        resolve()
      })
    })
  }

  private async stopOne(running: Running): Promise<void> {
    this.running.delete(running.name)
    const child = running.process
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<boolean>(resolve => child.once('exit', () => resolve(true)))
      const within = () => Promise.race([exited, new Promise<boolean>(resolve => setTimeout(() => resolve(false), STOP_GRACE_MS).unref())])
      child.kill()
      // A process stuck in the plugin's code (the busy loop the watchdog stops) may never handle SIGTERM.
      if (!await within()) {
        child.kill('SIGKILL')
        if (!await within()) loggerFor(running.name).error(`its process ${child.pid ?? ''} did not end after SIGKILL`)
      }
    }
    rmSync(running.dir, { recursive: true, force: true })
  }

  /** Starts the watchdog while plugins run, stops it when none do. */
  private watch(): void {
    if (!this.running.size) {
      if (this.watchdog) clearInterval(this.watchdog)
      this.watchdog = undefined
      return
    }
    if (this.watchdog) return
    this.watchdog = setInterval(() => void this.check(), this.options.watchIntervalMs ?? WATCH_INTERVAL_MS)
    this.watchdog.unref()
  }

  /** One round of the watchdog: a plugin over its limits is stopped, then reported (`onLimit`). */
  async check(now = Date.now()): Promise<void> {
    const sampler = this.options.sampler ?? procSampler
    for (const running of [...this.running.values()]) {
      const pid = running.process.pid
      const usage = pid ? sampler(pid) : null
      if (!usage) continue
      running.samples.push({ at: now, cpuMs: usage.cpuMs })
      if (running.samples.length > WATCH_WINDOW) running.samples.shift()
      const reason = overLimit(running.samples, usage.rssBytes, this.limits)
      if (!reason) continue
      loggerFor(running.name).error(`stopped: ${reason}`)
      await this.stopOne(running)
      try {
        await this.options.onLimit?.(running.name, reason)
      } catch (error) {
        loggerFor(running.name).error('could not switch the plugin off', { error })
      }
    }
    this.watch()
  }

  /** Stops every plugin and the bridge (graceful shutdown). */
  async close(): Promise<void> {
    await this.syncing.catch(() => {})
    if (this.watchdog) clearInterval(this.watchdog)
    this.watchdog = undefined
    for (const running of [...this.running.values()]) await this.stopOne(running)
    await new Promise<void>(resolve => (this.bridge ? this.bridge.close(() => resolve()) : resolve()))
    this.bridge = undefined
  }

  /** Where a running plugin answers, and the secret its inbound worker asks for. */
  private addressOf(plugin: string): { port: number, inbound: string } | null {
    const running = this.running.get(plugin)
    return running ? { port: running.port, inbound: running.inbound } : null
  }

  async route(plugin: string, request: SandboxRouteRequest): Promise<Response> {
    const address = this.addressOf(plugin)
    if (!address) return Response.json({ error: { code: 'UNAVAILABLE', message: 'The plugin is not running', key: 'api.errors.pluginNotRunning' } }, { status: 503 })
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(request.query)) for (const one of [value].flat()) query.append(key, one)
    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers)) if (value) headers.set(name, value)
    if (request.actor) headers.set('x-shade-actor', JSON.stringify(request.actor))
    headers.set('x-shade-inbound', address.inbound)
    try {
      return await fetch(`http://127.0.0.1:${address.port}${request.path}${query.size ? `?${query}` : ''}`, {
        method: request.method,
        headers,
        ...(request.body !== undefined && request.method !== 'GET' ? { body: request.body } : {}),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS)
      })
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError'
      return Response.json({ error: { code: 'BAD_GATEWAY', message: timedOut ? 'The plugin took longer than 10 seconds' : 'The plugin did not answer' } }, { status: timedOut ? 504 : 502 })
    }
  }

  /**
   * An event the plugin hears (decision 0014), in its ids view: `POST /__shade/events/<name>`.
   * Throws unless it answers 2xx, so the delivery is tried again and, at its last try, listed among the failed ones.
   */
  async event(plugin: string, name: string, payload: unknown): Promise<void> {
    const address = this.addressOf(plugin)
    if (!address) throw new Error(`the ${plugin} plugin is not running in the sandbox`)
    const answer = await fetch(`http://127.0.0.1:${address.port}/__shade/events/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shade-inbound': address.inbound },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS)
    })
    if (!answer.ok) throw new Error(`the ${plugin} plugin answered ${answer.status} to ${name}`)
  }

  /**
   * One run of a schedule (decision 0011 point 20): `POST /__shade/schedules/<name>`, with no body and no actor, as the
   * plugin's own. The plugin answers when the run is done; anything but 2xx, more than 10 seconds or `signal` aborting
   * (the worker called the run off) throws, and the scheduler counts the run as failed. What it calls meanwhile goes
   * through the bridge as its own, with its capabilities and limits.
   */
  async schedule(plugin: string, name: string, signal: AbortSignal): Promise<void> {
    const address = this.addressOf(plugin)
    if (!address) throw new Error(`the ${plugin} plugin is not running in the sandbox`)
    const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS)
    let answer: Response
    try {
      answer = await fetch(`http://127.0.0.1:${address.port}/__shade/schedules/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'x-shade-inbound': address.inbound },
        signal: AbortSignal.any([timeout, signal])
      })
    } catch (error) {
      // Called off by the worker: its own reason, so the scheduler knows it from a failure.
      if (signal.aborted) throw signal.reason
      if (timeout.aborted) throw new Error(`the ${plugin} plugin's schedule ${name} took longer than 10 seconds`, { cause: error })
      throw error
    }
    // Its answer is not read beyond the status: what a run does is in what it called.
    await answer.body?.cancel()
    if (!answer.ok) throw new Error(`the ${plugin} plugin answered ${answer.status} to its schedule ${name}`)
  }

  /**
   * An untrusted plugin's own health check (decision 0013 point 19): `GET /__shade/health`, answered with
   * `{ ok, note? }` (at most 4 KB). `signal` is the round's limit; anything else throws, which counts as unhealthy.
   */
  async health(plugin: string, signal: AbortSignal): Promise<{ ok: boolean, note?: string }> {
    const address = this.addressOf(plugin)
    if (!address) throw new Error('The plugin is not running')
    const answer = await fetch(`http://127.0.0.1:${address.port}/__shade/health`, { headers: { 'x-shade-inbound': address.inbound }, signal })
    if (!answer.ok) throw new Error(`The plugin answered ${answer.status} to its health check`)
    // Read up to the cap and no further: a plugin that streams on is cut off, not kept in the API's memory.
    const bytes = await readCapped(answer, HEALTH_ANSWER_MAX)
    if (!bytes) throw new Error('The health answer is longer than 4 KB')
    let body: unknown
    try {
      body = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      throw new Error('The health answer is not JSON')
    }
    const { ok, note } = (body ?? {}) as { ok?: unknown, note?: unknown }
    if (typeof ok !== 'boolean' || (note !== undefined && typeof note !== 'string')) throw new Error('The health answer is not { ok, note }')
    return note === undefined ? { ok } : { ok, note }
  }
}

/** The longest health answer an untrusted plugin may give. */
const HEALTH_ANSWER_MAX = 4096

/** What workerd needs from the environment to run; the API's own variables never reach it. */
const SANDBOX_ENV = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'TZ']

/**
 * The environment of a plugin's workerd process: only what it needs to start, so DATABASE_URL, REDIS_URL, APP_SECRET,
 * storage and payment keys are out of reach even if a plugin escaped workerd's isolation (decision 0011: workerd is
 * one layer, not the only one).
 */
export function sandboxEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(SANDBOX_ENV.filter(name => env[name] !== undefined).map(name => [name, env[name]]))
}
