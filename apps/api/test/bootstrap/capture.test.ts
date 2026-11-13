import { createHookRunner, type HookHandlers } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import type { BackgroundSchedule } from '@shadestack/core/plugins'
import * as tables from '@shadestack/core/tables'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baseContext } from '../../src/http/context.ts'
import { hookFailures, onUnhandledRejection, reportOnce, reportRecovered, sandboxCrashes } from '../../src/bootstrap/capture.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { startBackground } from '../../src/bootstrap/worker.ts'
import { captureLog } from '../testing/log.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * The capture points of the API process (decision 0019), each on a real runtime whose error log is a test database:
 * what fails ends up in the log with its source, and a failing forwarder never feeds itself.
 */
describe.skipIf(!TEST_DATABASE_URL)('where the API catches what fails (decision 0019)', () => {
  let test: TestDatabase
  let runtime: Runtime
  let captured: ReturnType<typeof captureLog>
  beforeEach(async () => {
    test = await createTestDatabase()
    captured = captureLog()
    // Nothing listens on port 1: the runtime's own pool is never used, its error log is the test database.
    // Redis's ports in memory (the scheduler's leases, the worker's heartbeat).
    runtime = testRuntime({}, { redis: memoryRedis() })
    Object.assign(runtime, { db: test.db })
    // No plugins until a test loads its own: a report's onErrorReported hooks never reach the real loader, whose
    // failure (on the unused pool) would be a second row in the log.
    withPlugins([])
  })
  afterEach(async () => {
    await runtime.close()
    captured.restore()
    vi.restoreAllMocks()
    await test.drop()
  })

  /** The runtime with these plugins loaded: their hooks run through the runtime's hook runner and its `onError`. */
  function withPlugins(plugins: { name: string, hooks?: HookHandlers }[], schedules: BackgroundSchedule[] = []) {
    const hooks = createHookRunner(plugins, hookFailures(report => runtime.reportError(report)))
    Object.assign(runtime, { plugins: vi.fn(async () => ({ plugins: [], routes: new Map(), hooks, schedules })) })
  }
  const logged = () => test.db.select().from(tables.errorLog)

  it('records a plugin hook that throws as source hook, with the plugin and the hook', async () => {
    withPlugins([{ name: 'shop', hooks: { onEntryPublish: async () => {
      throw new Error('The shop could not rebuild its feed')
    } } }])
    await runtime.hooks.run(baseContext(runtime, 'admin'), 'onEntryPublish', { collection: 'forms', entry: {} } as never)
    await vi.waitFor(async () => expect(await logged()).toMatchObject([{ source: 'hook', plugin: 'shop', scope: 'onEntryPublish', message: 'The shop could not rebuild its feed', count: 1 }]))
  })

  it('records nothing for an onErrorReported handler that throws, so a broken forwarder never reports itself', async () => {
    const forwarded: string[] = []
    withPlugins([{ name: 'forwarder', hooks: { onErrorReported: async (_ctx, { group }) => {
      forwarded.push(group.message)
      throw new Error('GlitchTip is down')
    } } }])
    const reports = vi.spyOn(runtime, 'reportError')
    await runtime.reportError({ source: 'api', error: new Error('Saving failed') })
    await vi.waitFor(() => expect(captured.lines).toContainEqual(expect.objectContaining({ msg: 'hook onErrorReported failed', plugin: 'forwarder', level: 'error' })))
    // The failure is logged and would be reported in the same step (bootstrap/capture.ts, hookFailures): no second
    // report started, so no loop; still the one error, heard once.
    expect(reports).toHaveBeenCalledTimes(1)
    expect(await logged()).toMatchObject([{ source: 'api', message: 'Saving failed', count: 1 }])
    expect(forwarded).toEqual(['Saving failed'])
  })

  it('records a job that throws as source job, with its plugin', async () => {
    let runs = 0
    withPlugins([], [{ name: 'shop.sync', plugin: 'shop', intervalMs: 20, run: async () => {
      runs++
      throw new Error('The stock sync failed')
    } }])
    // The worker container role's background work, with only the test's schedule (bootstrap/worker.ts).
    const stop = await startBackground(runtime, { include: schedule => schedule.name === 'shop.sync' })
    try {
      await vi.waitFor(async () => expect(await logged()).toMatchObject([{ source: 'job', plugin: 'shop', scope: 'shop.sync', message: 'The stock sync failed' }]), { timeout: 5_000 })
    } finally {
      await stop()
    }
    expect(runs).toBeGreaterThan(0)
    expect(captured.lines).toContainEqual(expect.objectContaining({ msg: 'job shop.sync failed', plugin: 'shop', level: 'error' }))
  })

  it('runs a report\'s hooks on the test\'s plugins, never the real loader: one report, one row', async () => {
    let heard = 0
    withPlugins([{ name: 'listener', hooks: { onErrorReported: async () => void heard++ } }])
    const reports = vi.spyOn(runtime, 'reportError')
    await runtime.reportError({ source: 'api', error: new Error('Saving failed') })
    // The hooks ran, on the test's plugins: the real loader (which would fail on the unused pool and report that too)
    // was never asked.
    await vi.waitFor(() => expect(heard).toBe(1))
    expect(reports).toHaveBeenCalledTimes(1)
    expect(await logged()).toMatchObject([{ source: 'api', message: 'Saving failed', count: 1 }])
    expect(captured.lines.filter(line => line.level === 'error')).toEqual([])
  })

  it('records an uploaded plugin\'s process that stopped by itself as source sandbox', async () => {
    // The sandbox calls this when a plugin's process exits on its own (sandbox/host.test.ts stops one for real).
    sandboxCrashes(report => runtime.reportError(report))('counter', 3)
    await vi.waitFor(async () => expect(await logged()).toMatchObject([{ source: 'sandbox', plugin: 'counter', name: 'SandboxCrash', message: 'The untrusted counter plugin stopped (exit code 3)' }]))
  })

  it('records an unhandled rejection, then stops the process with exit code 1', async () => {
    const order: string[] = []
    const exit = vi.fn(() => void order.push('exit'))
    await onUnhandledRejection(new Error('Nobody waited for this'), async (report) => {
      await runtime.reportError(report)
      order.push('recorded')
    }, { exit })
    expect(order).toEqual(['recorded', 'exit'])
    expect(exit).toHaveBeenCalledWith(1)
    expect(await logged()).toMatchObject([{ source: 'api', scope: 'unhandled rejection', message: 'Nobody waited for this' }])
  })

  it('stops the process even when the error log does not answer, after a short wait', async () => {
    const exit = vi.fn()
    const started = Date.now()
    await onUnhandledRejection('a plain string', () => new Promise(() => {}), { exit, waitMs: 50 })
    expect(exit).toHaveBeenCalledWith(1)
    expect(Date.now() - started).toBeLessThan(1_000)
    // A report that fails is no reason to keep running either.
    const failing = vi.fn()
    await onUnhandledRejection('again', () => Promise.reject(new Error('database gone')), { exit: failing, waitMs: 50 })
    expect(failing).toHaveBeenCalledWith(1)
  })
})

describe('reportOnce', () => {
  it('logs a failure once per outage: after the operation succeeds again, the next failure is logged again', () => {
    const log = captureLog()
    try {
      const key = `test:${Math.random()}`
      expect(reportOnce(key, 'could not re-read the probe', new Error('database gone'))).toBe(true)
      expect(reportOnce(key, 'could not re-read the probe', new Error('database gone'))).toBe(false)
      reportRecovered(key)
      // Day 20: a new outage is a new line (and, where the caller records it, a new error-log entry).
      expect(reportOnce(key, 'could not re-read the probe', new Error('database gone again'))).toBe(true)
      // Recovering what never failed says nothing.
      reportRecovered(`test:${Math.random()}`)
      expect(log.lines.map(line => line.msg)).toEqual(['could not re-read the probe', 'recovered: could not re-read the probe', 'could not re-read the probe'])
    } finally {
      log.restore()
    }
  })
})
