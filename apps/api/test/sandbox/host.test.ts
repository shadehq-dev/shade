import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { recordError } from '@shadestack/core/services'
import { memoryCoordination } from '@shadestack/core/testing'
import * as tables from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { captureLog } from '../testing/log.ts'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { sandboxCrashes } from '../../src/bootstrap/capture.ts'
import { configOf, overLimit, sandboxEnv, SandboxHost, slowReloadWarning, type ProcessUsage } from '../../src/sandbox/host.ts'

/*
 * The sandbox for real (decision 0011): workerd runs a module, which reaches SHADE only through the bridge. The
 * module below tries what it may and what it may not.
 */
const CODE = `
import { connect } from 'shade'
export default {
  async fetch(request, env) {
    const shade = connect(env)
    const url = new URL(request.url)
    const reply = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
    const attempt = async (run) => { try { return { ok: await run() } } catch (error) { return { error: error.code ?? error.message } } }
    if (url.pathname === '/count') {
      const count = ((await shade.kv.get('count')) ?? 0) + 1
      await shade.kv.set('count', count)
      return reply({ count, actor: request.headers.get('x-shade-actor') })
    }
    if (url.pathname === '/hits') {
      // Twenty at once: every one counts (kv.increment is one atomic statement in SHADE).
      const counts = await attempt(() => Promise.all(Array.from({ length: 20 }, () => shade.kv.increment('hits'))))
      return reply({ counts: counts.ok ? counts.ok.sort((a, b) => a - b) : null, error: counts.error ?? null, total: counts.ok ? await shade.kv.get('hits') : null })
    }
    if (url.pathname === '/settings') return reply(await shade.settings())
    if (url.pathname === '/escape') {
      return reply({
        env: Object.keys(env),
        processEnv: Object.keys(globalThis.process?.env ?? {}),
        require: typeof require,
        // workerd's node:fs is its own virtual file system: the module's code, an in-memory /tmp, no server files.
        files: await attempt(async () => (await import('node:fs')).readdirSync('/').sort()),
        passwd: await attempt(async () => (await import('node:fs')).readFileSync('/etc/passwd', 'utf8')),
        content: await attempt(() => shade.content.read('/shelf/books')),
        email: await attempt(() => shade.email.toAdmins('Hi', 'Hello')),
        allowed: await attempt(async () => (await fetch('https://api.example.test/ok')).status),
        other: await attempt(async () => (await fetch('https://evil.example/steal')).status),
        plain: await attempt(async () => (await fetch('http://api.example.test/ok')).status)
      })
    }
    if (url.pathname === '/break') {
      await shade.kv.set('broken', true)
      return reply({ ok: true })
    }
    if (url.pathname === '/endless') {
      await shade.kv.set('endless', true)
      return reply({ ok: true })
    }
    if (url.pathname === '/__shade/health') {
      // An answer that never ends: SHADE must stop reading at its cap.
      if (await shade.kv.get('endless')) return new Response(new ReadableStream({ pull(controller) { controller.enqueue(new TextEncoder().encode(' '.repeat(65536))) } }))
      if (await shade.kv.get('broken')) return new Response('not today', { headers: { 'content-type': 'text/plain' } })
      return reply({ ok: true, note: 'Counting' })
    }
    if (url.pathname.startsWith('/__shade/events/')) {
      await shade.kv.set('heard', { event: url.pathname.split('/').pop(), payload: await request.json() })
      return reply({ ok: true })
    }
    if (url.pathname === '/__shade/schedules/tick') {
      await shade.kv.increment('ticks')
      return new Response(null, { status: 204 })
    }
    if (url.pathname === '/__shade/schedules/fail') return reply({ error: 'no' }, 500)
    if (url.pathname === '/__shade/schedules/hang') return new Promise(() => {})
    return reply({ path: url.pathname }, 404)
  }
}
`

describe('the sandbox', () => {
  let test: TestDatabase
  let host: SandboxHost
  const seen: string[] = []
  /** What the watchdog reads per process id; nothing by default, so it does not interfere. */
  const usage = new Map<number, ProcessUsage>()
  const stopped: [string, string][] = []

  beforeAll(async () => {
    test = await createTestDatabase()
    await test.owner.insert(tables.untrustedModules).values({
      name: 'counter',
      version: '1.0.0',
      code: CODE,
      manifest: { format: 1, formatVersion: 2, name: 'counter', version: '1.0.0', description: 'Counts', capabilities: { kv: { data: { personal: 'none', purpose: 'Its counts' } }, network: { hosts: ['api.example.test'] } }, routes: [], on: [], schedules: [], adminPages: [], settings: { fields: [{ kind: 'text', name: 'greeting', label: 'Greeting' }], secrets: [] } }
    })
    await test.owner.insert(tables.plugins).values({ name: 'counter', enabled: true, settings: { greeting: 'Hallo' } })
    // The call limit counts on the instance's counters (Redis), here in memory.
    host = new SandboxHost({ db: test.db, counters: memoryCoordination().counters } as never, {
      fetch: async (target) => {
        seen.push(String(target))
        return new Response('fine', { status: 200, headers: { 'content-type': 'text/plain' } })
      },
      // The module's host, resolved to a public address (no lookup in tests); the egress checks every address.
      resolve: async () => ['8.8.8.8'],
      sampler: pid => usage.get(pid) ?? null,
      // Rounds are run by hand below.
      watchIntervalMs: 3_600_000,
      onLimit: (plugin, reason) => void stopped.push([plugin, reason]),
      // What the runtime does with a crash (decision 0018): the error log, here the test database's.
      onCrash: sandboxCrashes(async (report) => {
        await recordError({ db: test.db, actor: null, via: 'api' } as never, report)
      })
    })
    await host.sync([{ name: 'counter', code: CODE }])
  }, 60_000)
  afterAll(async () => {
    await host?.close()
    await test?.drop()
  })

  const call = (path: string, actor: { id: string, role: string } | null = null) =>
    host.route('counter', { method: 'GET', path, query: {}, headers: {}, actor })

  it('runs the plugin, with its own storage and the editor who called', async () => {
    expect(await (await call('/count')).json()).toEqual({ count: 1, actor: null })
    expect(await (await call('/count', { id: 'u1', role: 'editor' })).json()).toEqual({ count: 2, actor: '{"id":"u1","role":"editor"}' })
    const [stored] = await test.owner.select().from(tables.moduleKvData)
    expect(stored).toMatchObject({ plugin: 'counter', key: 'count', value: 2 })
  })

  it('gives the plugin its own settings', async () => {
    expect(await (await call('/settings')).json()).toEqual({ greeting: 'Hallo' })
  })

  it('keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https', async () => {
    const result = await (await call('/escape')).json()
    expect(result).toMatchObject({
      env: ['SHADE'],
      processEnv: [],
      require: 'undefined',
      content: { error: 'FORBIDDEN' },
      email: { error: 'FORBIDDEN' },
      allowed: { ok: 200 }
    })
    expect(result.files).toEqual({ ok: ['bundle', 'dev', 'tmp'] })
    expect(result.passwd.ok).toBeUndefined()
    expect(result.other.ok ?? result.other.error).toBe(403)
    expect(result.plain.ok ?? result.plain.error).toBe(403)
    expect(seen).toEqual(['https://api.example.test/ok'])
  })

  it('answers only SHADE: another process on the server gets 403 from the plugin\'s port', async () => {
    const { port } = (host as unknown as { running: Map<string, { port: number }> }).running.get('counter')!
    const forged = await fetch(`http://127.0.0.1:${port}/count`, { headers: { 'x-shade-actor': JSON.stringify({ id: 'u1', role: 'admin' }) } })
    expect(forged.status).toBe(403)
    expect((await fetch(`http://127.0.0.1:${port}/count`, { headers: { 'x-shade-inbound': 'a guess' } })).status).toBe(403)
    // SHADE's own calls still arrive, without the secret.
    expect(await (await call('/count')).json()).toMatchObject({ actor: null })
  })

  it('passes the events it hears to the plugin (decision 0014)', async () => {
    const event = { id: 'e1', name: 'entries.entry.published', subject: { type: 'posts', id: 'p1' }, data: null }
    await host.event('counter', 'entries.entry.published', event)
    const heard = (await test.owner.select().from(tables.moduleKvData)).find(row => row.key === 'heard')
    expect(heard?.value).toEqual({ event: 'entries.entry.published', payload: event })
  })

  it('asks the plugin its own health check, and refuses an answer that is not { ok, note } (decision 0013 point 19)', async () => {
    const signal = AbortSignal.timeout(10_000)
    expect(await host.health('counter', signal)).toEqual({ ok: true, note: 'Counting' })
    await call('/break')
    await expect(host.health('counter', signal)).rejects.toThrow('The health answer is not JSON')
    await test.owner.delete(tables.moduleKvData).where(and(eq(tables.moduleKvData.plugin, 'counter'), eq(tables.moduleKvData.key, 'broken')))
    await expect(host.health('nobody', signal)).rejects.toThrow('The plugin is not running')
  })

  it('runs a schedule as the plugin itself: done when it answers 2xx, failed otherwise, and called off by the worker (decision 0011 point 20)', async () => {
    const signal = new AbortController().signal
    await host.schedule('counter', 'tick', signal)
    const ticks = (await test.owner.select().from(tables.moduleKvData)).find(row => row.key === 'ticks')
    expect(ticks?.counter).toBe(1)
    await expect(host.schedule('counter', 'fail', signal)).rejects.toThrow('the counter plugin answered 500 to its schedule fail')
    // A schedule it doesn't answer for is no success either.
    await expect(host.schedule('counter', 'unknown', signal)).rejects.toThrow('answered 404')
    // Called off (the module switched off, the worker stopping): the call ends at once, with the worker's reason.
    const stop = new AbortController()
    const hanging = host.schedule('counter', 'hang', stop.signal)
    const reason = new Error('called off')
    stop.abort(reason)
    await expect(hanging).rejects.toBe(reason)
    await expect(host.schedule('nobody', 'tick', signal)).rejects.toThrow('the nobody plugin is not running in the sandbox')
  })

  it('stops reading a health answer at 4 KB, however long the plugin streams', async () => {
    await call('/endless')
    try {
      const started = Date.now()
      await expect(host.health('counter', AbortSignal.timeout(5_000))).rejects.toThrow('The health answer is longer than 4 KB')
      expect(Date.now() - started).toBeLessThan(2_000)
    } finally {
      await test.owner.delete(tables.moduleKvData).where(and(eq(tables.moduleKvData.plugin, 'counter'), eq(tables.moduleKvData.key, 'endless')))
    }
  })

  it('gives an untrusted plugin kv.increment only with the kv capability, atomically', async () => {
    // counter's package declares kv.
    expect(await (await call('/hits')).json()).toEqual({ counts: Array.from({ length: 20 }, (_, i) => i + 1), error: null, total: 20 })
    const [stored] = await test.owner.select().from(tables.moduleKvData).where(and(eq(tables.moduleKvData.plugin, 'counter'), eq(tables.moduleKvData.key, 'hits')))
    expect(stored).toMatchObject({ counter: 20, value: null, accountId: null })
    // A package that declares capabilities without kv gets no kv: refused, counted for the module, nothing written.
    await test.owner.insert(tables.untrustedModules).values({
      name: 'nokv',
      version: '1.0.0',
      code: CODE,
      manifest: { format: 1, formatVersion: 2, name: 'nokv', version: '1.0.0', description: 'No kv', capabilities: { http: {} }, routes: [], on: [], adminPages: [] } as never
    })
    await test.owner.insert(tables.plugins).values({ name: 'nokv', enabled: true, settings: {} })
    await host.sync([{ name: 'counter', code: CODE }, { name: 'nokv', code: CODE }])
    expect(await (await host.route('nokv', { method: 'GET', path: '/hits', query: {}, headers: {}, actor: null })).json()).toEqual({ counts: null, error: 'FORBIDDEN', total: null })
    expect(await test.owner.select().from(tables.moduleKvData).where(eq(tables.moduleKvData.plugin, 'nokv'))).toEqual([])
    const [refused] = await test.owner.select().from(tables.moduleRefusals).where(eq(tables.moduleRefusals.plugin, 'nokv'))
    expect(refused).toMatchObject({ lastAction: 'capability.kv' })
    expect(refused!.count).toBeGreaterThanOrEqual(1)
    await host.sync([{ name: 'counter', code: CODE }])
  })

  it('runs each plugin in its own process, and the watchdog stops one that uses too much CPU (decision 0011)', async () => {
    // Only the new module starts; a sync queued behind it reports how long it waited (a slow switch says so).
    const [first, second] = await Promise.all([
      host.sync([{ name: 'counter', code: CODE }, { name: 'busy', code: CODE }]),
      host.sync([{ name: 'counter', code: CODE }, { name: 'busy', code: CODE }])
    ])
    expect(Object.keys(first.startMs)).toEqual(['busy'])
    expect(second.startMs).toEqual({})
    expect(second.queuedMs).toBeGreaterThanOrEqual(first.startMs.busy!)
    const pids = host.pids
    expect(pids.counter).toBeTruthy()
    expect(pids.busy).toBeTruthy()
    expect(pids.counter).not.toBe(pids.busy)

    // A minute of samples: busy uses a whole core, counter almost nothing.
    const start = Date.now()
    for (let i = 0; i < 12; i++) {
      usage.set(pids.busy!, { cpuMs: i * 5_000, rssBytes: 50 * 1024 * 1024 })
      usage.set(pids.counter!, { cpuMs: i * 10, rssBytes: 50 * 1024 * 1024 })
      await host.check(start + i * 5_000)
    }
    expect(host.plugins).toEqual(['counter'])
    expect(stopped).toEqual([['busy', 'it used 100% CPU for a minute (the limit is 50%)']])
    expect((await host.route('busy', { method: 'GET', path: '/count', query: {}, headers: {}, actor: null })).status).toBe(503)
    expect((await call('/count')).status).toBe(200)
  })

  it('records a plugin process that stops by itself in the error log as source sandbox (decision 0018)', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    process.kill(host.pids.counter!)
    await vi.waitFor(async () => expect(await test.owner.select().from(tables.errorLog)).toMatchObject([{ source: 'sandbox', plugin: 'counter', name: 'SandboxCrash' }]), { timeout: 10_000 })
    expect(host.plugins).toEqual([])
    // The watchdog's stop of `busy` above was no crash: it is not in the log.
    expect((await test.owner.select().from(tables.errorLog)).map(row => row.plugin)).toEqual(['counter'])
    quiet.mockRestore()
  })

  it('does not start a crashed plugin again until its code changes, so one that always crashes is not respawned every minute', async () => {
    // The re-read after the crash above: the same code stays stopped, and is not reported again.
    await host.sync([{ name: 'counter', code: CODE }])
    expect(host.plugins).toEqual([])
    expect(await test.owner.select().from(tables.errorLog)).toHaveLength(1)
    // New code (an update), or switched off and on: it starts.
    await host.sync([])
    await host.sync([{ name: 'counter', code: CODE }])
    expect(host.plugins).toEqual(['counter'])
  }, 30_000)

  it('leaves a plugin out whose process does not start, and still starts the others (state machines S1)', async () => {
    const logged = captureLog()
    const crashes: string[] = []
    const other = new SandboxHost({ db: test.db, counters: memoryCoordination().counters } as never, { watchIntervalMs: 3_600_000, onCrash: plugin => void crashes.push(plugin) })
    try {
      // Code workerd can't load: its process exits before it answers.
      await other.sync([{ name: 'broken', code: 'export default {' }, { name: 'counter', code: CODE }])
      expect(other.plugins).toEqual(['counter'])
      expect(logged.lines).toContainEqual(expect.objectContaining({ level: 'error', plugin: 'broken', error: expect.objectContaining({ message: expect.stringContaining('did not start') }) }))
      // A failed start is no crash: not in the error log as one, and said once until a start works.
      expect(crashes).toEqual([])
      await other.sync([{ name: 'broken', code: 'export default {' }, { name: 'counter', code: CODE }])
      expect(logged.lines.filter(line => line.plugin === 'broken' && line.level === 'error' && String(line.msg).startsWith('could not start'))).toHaveLength(1)
    } finally {
      await other.close()
      logged.restore()
    }
  }, 60_000)

  it('starts workerd from the path it is given instead of the binary of the npm package (SHADE_WORKERD_PATH)', async () => {
    const logged = captureLog()
    const missing = join(tmpdir(), 'shade-no-workerd', 'workerd')
    const other = new SandboxHost({ db: test.db, counters: memoryCoordination().counters } as never, { watchIntervalMs: 3_600_000, workerdPath: missing })
    try {
      await other.sync([{ name: 'counter', code: CODE }])
      expect(other.plugins).toEqual([])
      expect(logged.lines).toContainEqual(expect.objectContaining({ level: 'error', plugin: 'counter', msg: expect.stringContaining('could not start') }))
    } finally {
      await other.close()
      logged.restore()
    }
    const given = new SandboxHost({ db: test.db, counters: memoryCoordination().counters } as never, { watchIntervalMs: 3_600_000, workerdPath: createRequire(import.meta.url)('workerd').default })
    try {
      await given.sync([{ name: 'counter', code: CODE }])
      expect(given.plugins).toEqual(['counter'])
    } finally {
      await given.close()
    }
  }, 60_000)

  it('stops the plugin when it is no longer on', async () => {
    await host.sync([])
    expect(host.plugins).toEqual([])
    expect((await call('/count')).status).toBe(503)
  })
})

describe('stopping the process of a plugin (decision 0011)', () => {
  it('sends SIGKILL when the process does not end after SIGTERM, as a plugin stuck in its own code does not', async () => {
    const { EventEmitter } = await import('node:events')
    const signals: string[] = []
    const child = Object.assign(new EventEmitter(), {
      pid: 4242,
      exitCode: null,
      signalCode: null,
      kill(signal: string = 'SIGTERM') {
        signals.push(signal)
        // A busy loop handles no SIGTERM; SIGKILL ends it.
        if (signal === 'SIGKILL') setImmediate(() => child.emit('exit', null, 'SIGKILL'))
        return true
      }
    })
    const host = new SandboxHost({} as never, { watchIntervalMs: 3_600_000 })
    ;(host as unknown as { running: Map<string, unknown> }).running.set('spinner', { name: 'spinner', code: '', process: child, dir: '/nonexistent/shade-sandbox-test', samples: [], up: true })
    await host.sync([])
    expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(host.plugins).toEqual([])
  }, 15_000)
})

describe('sandbox limits (decision 0011)', () => {
  it('caps the V8 heap of each plugin process', () => {
    expect(configOf(4000, { name: 'counter', port: 5000, token: 't', inbound: 'i' }, '2026-10-14', 128)).toContain('v8Flags = [ "--max-old-space-size=128" ]')
  })

  it('averages CPU over the window and checks resident memory at once', () => {
    const limits = { memoryMb: 128, cpuPercent: 50 }
    const samples = (perSample: number) => Array.from({ length: 12 }, (_, i) => ({ at: i * 5_000, cpuMs: i * perSample }))
    expect(overLimit(samples(2_000), 0, limits)).toBeNull()
    expect(overLimit(samples(3_000), 0, limits)).toBe('it used 60% CPU for a minute (the limit is 50%)')
    expect(overLimit(samples(5_000).slice(0, 5), 0, limits)).toBeNull()
    expect(overLimit([], 300 * 1024 * 1024, limits)).toBe('it used more than 256 MB of memory')
  })
})

describe('slowReloadWarning', () => {
  it('says nothing about a quick reload', () => {
    expect(slowReloadWarning('switching greeter on', { 'saving the switch': 30, 'starting greeter': 170 })).toBeNull()
  })

  it('names what was slow, slowest first, leaving out steps that took no time', () => {
    expect(slowReloadWarning('switching greeter on', {
      'saving the switch': 30,
      'reading the untrusted plugins': 0,
      'waiting for earlier syncs': 9_800,
      'starting greeter': 170
    })).toBe('[sandbox] switching greeter on took 10.0 s: waiting for earlier syncs 9.8 s, starting greeter 0.2 s, saving the switch 0.0 s')
  })
})

describe('sandboxEnv', () => {
  it('passes only what workerd needs to start, never the API\'s secrets', () => {
    const env = sandboxEnv({ PATH: '/usr/bin', TZ: 'Europe/Amsterdam', DATABASE_URL: 'postgres://shade:secret@db/shade', REDIS_URL: 'redis://:secret@redis:6379', APP_SECRET: 'x'.repeat(48), STORAGE_S3_SECRET_ACCESS_KEY: 'key' })
    expect(env).toEqual({ PATH: '/usr/bin', TZ: 'Europe/Amsterdam' })
  })
})
