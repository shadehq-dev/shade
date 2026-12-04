import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { listProcessStatus, requestProcessRestart, setOptionalCapability, setModuleEnabled, SYSTEM_ACTOR_ID, type ProcessThread, type ProcessThreadSpec, type ServiceContext, type ThreadFactory } from '@shadestack/core/services'
import { manualClock, type ManualClock, defineModule } from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadModules, type LoadedModules, type ShadeModule } from '@shadestack/core/installed'
import * as tables from '@shadestack/core/testing'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { baseContext } from '../../src/http/context.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { startRoleWork } from '../../src/bootstrap/worker.ts'
import { threadConfig } from '../../src/bootstrap/processes.ts'
import { loadConfig } from '../../src/config.ts'
import { memoryRedis } from '../testing/redis.ts'
import { roleRuntime } from '../testing/runtime.ts'

/*
 * Modules' processes on the worker container role (decision 0004 point 3, decision 0013 point 12; module platform
 * design §4.4, §7.1 item 10): the supervisor runs what the module switch, the process capability and the signed
 * declaration say, follows the `packages` message (a module switched on or off, an optional capability, an admin's
 * Restart on every worker), writes each change to `module_process_status` and each crash to the error log, and never
 * runs on the admin or public container roles. Each container is a runtime on the test database and the same memory
 * ports; the threads are fakes the test drives.
 */

const probeDir = fileURLToPath(new URL('../../../../shade/test/testing/fixtures/modules/process-probe', import.meta.url))

/** A thread the test drives. */
class FakeThread implements ProcessThread {
  readonly exited: Promise<{ code: number, error?: string }>
  stopped = false
  #end: (result: { code: number, error?: string }) => void = () => {}
  readonly spec: ProcessThreadSpec
  readonly holder: string
  constructor(spec: ProcessThreadSpec, holder: string) {
    this.spec = spec
    this.holder = holder
    this.exited = new Promise((resolve) => {
      this.#end = resolve
    })
  }

  onHeartbeat(): void {}
  exit(code: number, error?: string): void {
    this.#end(error === undefined ? { code } : { code, error })
  }

  stop(): void {
    this.stopped = true
    queueMicrotask(() => this.exit(0))
  }

  async terminate(): Promise<void> {
    this.exit(1)
  }
}

describe('the worker\'s processes', () => {
  let test: TestDatabase
  let loaded: LoadedModules
  let clock: ManualClock
  let redis: RedisPorts
  const threads: FakeThread[] = []
  const stops: (() => Promise<void>)[] = []

  /** An optional process, for the capability's switch. */
  const optional: ShadeModule = defineModule({
    name: 'optional-probe',
    version: '0.1.0',
    description: 'Test only',
    capabilities: { process: { need: 'optional', processes: { tidy: { mode: 'per-instance' } } } },
    processes: [{ name: 'tidy', run: async () => {} }]
  })

  beforeAll(async () => {
    test = await createTestDatabase()
    const probe = ((await import(`${probeDir}/module.ts`)) as { default: ShadeModule }).default
    loaded = await loadModules([probe, optional], { db: test.db, migrate: false, moduleDirs: { 'process-probe': probeDir, 'optional-probe': probeDir } })
  })
  afterAll(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const table of [tables.modules, tables.moduleProcessStatus, tables.moduleCapabilities, tables.errorLog, tables.auditLog]) await test.owner.delete(table)
    threads.length = 0
    clock = manualClock(Date.now())
    redis = memoryRedis(clock)
  })
  afterEach(async () => {
    for (const stop of stops.splice(0)) await stop()
    vi.restoreAllMocks()
  })

  /** A container of `role` on the test database and the instance's Redis, with the test's modules loaded. */
  function container(role: 'admin' | 'public' | 'worker' | 'all'): Runtime {
    const runtime = roleRuntime(role, { redis, clock })
    return Object.assign(runtime, { db: test.db, plugins: async () => loaded })
  }

  /** Threads made by `holder`'s supervisor. */
  const factory = (holder: string): ThreadFactory => (spec) => {
    const thread = new FakeThread(spec, holder)
    threads.push(thread)
    return thread
  }

  async function startWorker(holder: string, role: 'worker' | 'admin' | 'public' = 'worker'): Promise<Runtime> {
    const runtime = container(role)
    stops.push(await startRoleWork(runtime, { holder, clock, include: () => false, threads: factory(holder) }))
    return runtime
  }

  const admin = (runtime: Runtime): ServiceContext => ({ ...baseContext(runtime, 'admin'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' } })
  /** The live threads, as `<holder> <module>:<process>`. */
  const live = () => threads.filter(thread => !thread.stopped).map(thread => `${thread.holder} ${thread.spec.plugin}:${thread.spec.process}`).sort()
  const eventually = async (check: () => unknown | Promise<unknown>) => {
    for (let tries = 0; ; tries++) {
      try {
        await check()
        return
      } catch (error) {
        if (tries > 100) throw error
        await clock.advance(0)
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    }
  }

  it('runs a plugin\'s processes as its switch, its capability and an admin\'s Restart say, following the plugins message', async () => {
    const one = await startWorker('w1')
    await startWorker('w2')
    // Off: nothing runs.
    expect(live()).toEqual([])
    // Switched on: its singleton runs on one worker, its per-instance process on both, with their signed parameters.
    await setModuleEnabled(admin(one), 'process-probe', { enabled: true })
    // Whichever worker heard the message first holds the singleton's lease; the other waits in standby.
    await eventually(() => expect(live().filter(name => name.endsWith(':counter'))).toHaveLength(1))
    const counter = threads.find(thread => thread.spec.process === 'counter')!
    const holder = counter.holder
    const standby = holder === 'w1' ? 'w2' : 'w1'
    await eventually(() => expect(live()).toEqual([`${holder} process-probe:counter`, 'w1 process-probe:crash', 'w2 process-probe:crash'].sort()))
    expect(counter.spec).toMatchObject({ memoryMb: 64, leaseToken: 1 })
    expect(threads.find(thread => thread.spec.process === 'crash')?.spec).toMatchObject({ memoryMb: 64 })
    await eventually(async () => expect((await listProcessStatus(admin(one), 'process-probe')).map(row => `${row.holder} ${row.process} ${row.status}${row.note ? ` (${row.note})` : ''}`).sort()).toEqual([
      `${holder} counter starting`,
      `${standby} counter stopped (standby on ${holder})`,
      'w1 crash starting',
      'w2 crash starting'
    ].sort()))

    // An admin's Restart: on every worker that has it, through the modules message.
    const before = threads.filter(thread => thread.spec.process === 'crash')
    await requestProcessRestart(admin(one), 'process-probe', 'crash')
    await eventually(() => expect(before.every(thread => thread.stopped)).toBe(true))
    await eventually(() => expect(live()).toEqual([`${holder} process-probe:counter`, 'w1 process-probe:crash', 'w2 process-probe:crash'].sort()))
    expect(threads).toHaveLength(5)

    // The optional process capability: off by default, so its process waits; switched on, it runs on both workers.
    await test.owner.insert(tables.modules).values({ name: 'optional-probe', enabled: true, settings: {} })
    await setOptionalCapability(admin(one), 'optional-probe', 'process', { on: true })
    await eventually(() => expect(live().filter(name => name.includes('tidy'))).toEqual(['w1 optional-probe:tidy', 'w2 optional-probe:tidy']))
    await setOptionalCapability(admin(one), 'optional-probe', 'process', { on: false })
    await eventually(() => expect(live().filter(name => name.includes('tidy'))).toEqual([]))

    // Switched off: every process of it stops, and says so.
    await setModuleEnabled(admin(one), 'process-probe', { enabled: false })
    await eventually(() => expect(live()).toEqual([]))
    await eventually(async () => expect((await listProcessStatus(admin(one), 'process-probe')).every(row => row.status === 'stopped')).toBe(true))
  })

  it('records a crash in the error log as the plugin\'s, with the process as its scope', async () => {
    const worker = await startWorker('w1')
    await setModuleEnabled(admin(worker), 'process-probe', { enabled: true })
    await eventually(() => expect(live()).toContain('w1 process-probe:crash'))
    threads.find(thread => thread.spec.process === 'crash')!.exit(1, 'The probe crashed on purpose')
    await eventually(async () => expect(await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.module, 'process-probe'))).toMatchObject([
      { source: 'package:process-probe', module: 'process-probe', scope: 'process:crash', message: 'The crash process of the process-probe plugin stopped: The probe crashed on purpose' }
    ]))
    await eventually(async () => expect((await listProcessStatus(admin(worker), 'process-probe')).find(row => row.process === 'crash')).toMatchObject({ status: 'backoff', restarts: 1, lastError: 'The probe crashed on purpose' }))
  })

  it('never runs a process on the admin or public container role (decision 0004 point 3)', async () => {
    const adminRole = await startWorker('a1', 'admin')
    await startWorker('p1', 'public')
    await setModuleEnabled(admin(adminRole), 'process-probe', { enabled: true })
    await clock.advance(120_000)
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(threads).toEqual([])
    expect(await test.owner.select().from(tables.moduleProcessStatus)).toEqual([])
  })
})

describe('a process thread\'s config', () => {
  it('drops the owner\'s and the backup role\'s addresses: a plugin\'s process runs as the running role (decision 0007 point 9)', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://shade_app:app@postgres:5432/shade',
      DATABASE_OWNER_URL: 'postgres://shade:owner@postgres:5432/shade',
      DATABASE_BACKUP_URL: 'postgres://shade_backup:backup@postgres:5432/shade',
      APP_SECRET: 'x'.repeat(32),
      REDIS_URL: 'redis://:secret@redis:6379'
    })
    const thread = threadConfig(config)
    expect(thread).toMatchObject({ DATABASE_URL: config.DATABASE_URL, DATABASE_OWNER_URL: '', DATABASE_BACKUP_URL: '', DATABASE_POOL_MAX: 2 })
    expect(JSON.stringify(thread)).not.toMatch(/owner@|backup@/)
  })
})
