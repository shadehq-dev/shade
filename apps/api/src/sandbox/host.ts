import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve, type ServerType } from '@hono/node-server'
import type { BridgeContext, SandboxCaller, SandboxRouteRequest } from '@shadecms/shade/core'
import type { SandboxHook } from '@shadecms/shade/schema'
import { createBridge } from './bridge'
import { GATE_SOURCE, SHADE_MODULE_SOURCE } from './workers'

/*
 * The sandbox for uploaded plugins (decision 0034): workerd as a child process of this API process, one worker per
 * plugin that is on, each on its own port on 127.0.0.1, each behind its own gate worker that leads only to the bridge.
 * `sync` brings it in line with the installed plugins (restarting workerd when they changed); `route` and `hook` call
 * into a plugin, with a time limit.
 */

const CALL_TIMEOUT_MS = 10_000
const START_TIMEOUT_MS = 20_000

export interface SandboxPlugin {
  name: string
  code: string
}

interface Running {
  name: string
  port: number
  token: string
}

/** A free port on 127.0.0.1 (taken by workerd right after; a clash makes workerd fail to start, and sync retries). */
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

/** workerd's configuration (Cap'n Proto text): per plugin its worker, its gate and its socket; the bridge outside. */
function configOf(bridgePort: number, running: readonly Running[], compatibilityDate: string): string {
  // Cap'n Proto names: camelCase, no dashes or underscores, so by position.
  const services = running.flatMap((plugin, index) => [
    `(name = "plugin-${plugin.name}", worker = .plugin${index})`,
    `(name = "gate-${plugin.name}", worker = .gate${index})`
  ])
  const workers = running.map((plugin, index) => `
const plugin${index} :Workerd.Worker = (
  modules = [
    (name = "plugin.js", esModule = embed "${plugin.name}.js"),
    (name = "shade", esModule = embed "shade.js"),
  ],
  compatibilityDate = "${compatibilityDate}",
  bindings = [ (name = "SHADE", service = "gate-${plugin.name}") ],
  globalOutbound = "gate-${plugin.name}",
);
const gate${index} :Workerd.Worker = (
  modules = [ (name = "gate.js", esModule = embed "gate.js") ],
  compatibilityDate = "${compatibilityDate}",
  bindings = [ (name = "BRIDGE", service = "bridge"), (name = "TOKEN", text = "${plugin.token}") ],
  globalOutbound = "bridge",
);`).join('\n')
  return `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    ${[...services, `(name = "bridge", external = (address = "127.0.0.1:${bridgePort}", http = ()))`].join(',\n    ')},
  ],
  sockets = [
    ${running.map(plugin => `(name = "${plugin.name}", address = "127.0.0.1:${plugin.port}", http = (), service = "plugin-${plugin.name}")`).join(',\n    ')}
  ],
);
${workers}
`
}

export class SandboxHost implements SandboxCaller {
  private bridge: ServerType | undefined
  private bridgePort = 0
  private process: ChildProcess | undefined
  private dir: string | undefined
  private running: Running[] = []
  private signature = ''
  private syncing: Promise<void> = Promise.resolve()

  constructor(
    private readonly ctx: BridgeContext,
    /** For tests: the bridge's outgoing fetch. */
    private readonly options: { fetch?: typeof fetch } = {}
  ) {}

  /** The plugins running now, by name. */
  get plugins(): string[] {
    return this.running.map(plugin => plugin.name)
  }

  /** Runs exactly these plugins (those that are on); nothing when the list is empty. Calls are queued, one at a time. */
  sync(plugins: readonly SandboxPlugin[]): Promise<void> {
    this.syncing = this.syncing.then(() => this.apply(plugins), () => this.apply(plugins))
    return this.syncing
  }

  private async apply(plugins: readonly SandboxPlugin[]): Promise<void> {
    const signature = JSON.stringify(plugins.map(plugin => [plugin.name, plugin.code]))
    if (signature === this.signature && (this.process || !plugins.length)) return
    await this.stop()
    this.signature = signature
    if (!plugins.length) return
    await this.startBridge()

    const require = createRequire(import.meta.url)
    const workerd = require('workerd') as { default: string, compatibilityDate: string }
    this.dir = mkdtempSync(join(tmpdir(), 'shade-sandbox-'))
    const running: Running[] = []
    for (const plugin of plugins) {
      running.push({ name: plugin.name, port: await freePort(), token: randomBytes(24).toString('base64url') })
      writeFileSync(join(this.dir, `${plugin.name}.js`), plugin.code)
    }
    writeFileSync(join(this.dir, 'gate.js'), GATE_SOURCE)
    writeFileSync(join(this.dir, 'shade.js'), SHADE_MODULE_SOURCE)
    writeFileSync(join(this.dir, 'config.capnp'), configOf(this.bridgePort, running, workerd.compatibilityDate))

    const child = spawn(workerd.default, ['serve', join(this.dir, 'config.capnp')], { stdio: ['ignore', 'pipe', 'pipe'] })
    const log = (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) if (line.trim()) console.info(`[sandbox] ${line}`)
    }
    child.stdout?.on('data', log)
    child.stderr?.on('data', log)
    child.on('exit', (code) => {
      if (this.process === child) {
        console.error(`[sandbox] workerd stopped (${code}); uploaded plugins are unavailable until the next change`)
        this.process = undefined
        this.running = []
        this.signature = ''
      }
    })
    this.process = child
    this.running = running
    await this.waitUntilUp(running)
  }

  private async waitUntilUp(running: readonly Running[]): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS
    for (const plugin of running) {
      for (;;) {
        try {
          await fetch(`http://127.0.0.1:${plugin.port}/__shade/ready`, { signal: AbortSignal.timeout(1000) })
          break
        } catch {
          if (!this.process || Date.now() > deadline) throw new Error(`[sandbox] the ${plugin.name} plugin did not start`)
          await new Promise(resolve => setTimeout(resolve, 150))
        }
      }
    }
  }

  private async startBridge(): Promise<void> {
    if (this.bridge) return
    const app = createBridge({ ctx: this.ctx, tokens: () => new Map(this.running.map(plugin => [plugin.token, plugin.name])), ...(this.options.fetch ? { fetch: this.options.fetch } : {}) })
    await new Promise<void>((resolve) => {
      this.bridge = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) => {
        this.bridgePort = info.port
        resolve()
      })
    })
  }

  private async stop(): Promise<void> {
    const child = this.process
    this.process = undefined
    this.running = []
    this.signature = ''
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve())
        child.kill()
        setTimeout(resolve, 3000).unref()
      })
    }
    if (this.dir) rmSync(this.dir, { recursive: true, force: true })
    this.dir = undefined
  }

  /** Stops workerd and the bridge (graceful shutdown). */
  async close(): Promise<void> {
    await this.syncing.catch(() => {})
    await this.stop()
    await new Promise<void>(resolve => (this.bridge ? this.bridge.close(() => resolve()) : resolve()))
    this.bridge = undefined
  }

  private portOf(plugin: string): number | null {
    return this.running.find(candidate => candidate.name === plugin)?.port ?? null
  }

  async route(plugin: string, request: SandboxRouteRequest): Promise<Response> {
    const port = this.portOf(plugin)
    if (!port) return Response.json({ error: { code: 'NOT_FOUND', message: 'The plugin is not running' } }, { status: 503 })
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(request.query)) for (const one of [value].flat()) query.append(key, one)
    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers)) if (value) headers.set(name, value)
    if (request.actor) headers.set('x-shade-actor', JSON.stringify(request.actor))
    try {
      return await fetch(`http://127.0.0.1:${port}${request.path}${query.size ? `?${query}` : ''}`, {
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

  async hook(plugin: string, hook: SandboxHook, payload: unknown): Promise<void> {
    const port = this.portOf(plugin)
    if (!port) return
    const answer = await fetch(`http://127.0.0.1:${port}/__shade/hooks/${hook}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS)
    })
    if (!answer.ok) throw new Error(`the ${plugin} plugin answered ${answer.status} to ${hook}`)
  }
}
