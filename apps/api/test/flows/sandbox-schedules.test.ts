import { readFileSync } from 'node:fs'
import { and, eq } from 'drizzle-orm'
import { installSandboxPackage, checkSandboxPackage, removeUntrustedModule, setModuleEnabled, updateUntrustedModuleSettings, type ServiceContext } from '@shadestack/core/services'
import { manualClock, installedModuleHealth, setInstalledModuleSwitch } from '@shadestack/core/testing'
import { loadModules, setUntrustedModules, type LoadedModules } from '@shadestack/core/installed'
import * as tables from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { baseContext } from '../../src/http/context.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { startBackground } from '../../src/bootstrap/worker.ts'
import { memoryRedis } from '../testing/redis.ts'
import { roleRuntime } from '../testing/runtime.ts'

/*
 * An untrusted module's schedules end to end (decision 0011 point 20), the batch's user: the `ticker` sandbox package
 * (testing/fixtures), uploaded with its consent, switched on, run by the worker's scheduler in the real sandbox
 * (workerd) at its due times, as itself through the bridge. It counts its ticks in its kv; its hourly report emails the
 * admins, which it did not ask for, so the bridge refuses and the run fails: recorded in the error log and on its
 * health card. Switched off, then removed, nothing of it runs any more.
 */
const TICKER = JSON.parse(readFileSync(new URL('../testing/fixtures/ticker.shade-module.json', import.meta.url), 'utf8')) as Record<string, unknown>

describe('an untrusted plugin\'s schedules (decision 0011 point 20)', () => {
  let test: TestDatabase
  let worker: Runtime
  let stop: (() => Promise<void>) | undefined
  let adminId = ''
  // Midnight in July (UTC): the tick is due every 15 minutes, the report at each full hour.
  const clock = manualClock(Date.parse('2026-07-01T00:00:00Z'))

  beforeAll(async () => {
    test = await createTestDatabase()
    // The catalog with no trusted module, as a worker loads it.
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    worker = roleRuntime('worker', { redis: memoryRedis(clock), clock })
    const loaded: LoadedModules = { plugins: [], routes: new Map(), schedules: [], migrated: {} }
    Object.assign(worker, { db: test.db, plugins: async () => loaded })
    const [member] = await test.owner.insert(tables.teamMembers).values({ email: 'admin@example.test', name: 'Admin', role: 'admin' }).returning()
    adminId = member!.id
  }, 60_000)
  afterAll(async () => {
    await stop?.()
    await worker?.close()
    setUntrustedModules([])
    setInstalledModuleSwitch([], [])
    await test?.drop()
  })

  /** An admin's request on the worker's database. */
  const admin = (): ServiceContext => ({ ...baseContext(worker, 'admin'), actor: { id: adminId, role: 'admin', name: 'Admin' } })
  /** The ticker's kv row by key. */
  const kv = async (key: string) => (await test.owner.select().from(tables.moduleKvData).where(and(eq(tables.moduleKvData.plugin, 'ticker'), eq(tables.moduleKvData.key, key))))[0]
  /** Moves the clock on, then waits for what its due times started (real calls into workerd) to end. */
  async function advance(ms: number, until: () => Promise<void>) {
    await clock.advance(ms)
    await vi.waitFor(until, { timeout: 20_000, interval: 100 })
  }

  it('asks the admin for its schedules, runs them in the sandbox as itself, records the failed one, and stops when switched off or removed', async () => {
    await updateUntrustedModuleSettings(admin(), { allowUntrusted: true })
    // The consent names each schedule, as a trusted module's.
    const consent = await checkSandboxPackage(admin(), TICKER)
    expect(consent.consent.capabilities.find(item => item.name === 'schedule')?.lines).toEqual(['report (cron 0 * * * * in Europe/Amsterdam)', 'tick (every 900 s)'])
    await installSandboxPackage(admin(), { file: TICKER, confirm: 'ticker' })
    // Installed switched off; in the catalog after the reload the install asks for, then switched on.
    await worker.reloadUntrustedModules()
    await setModuleEnabled(admin(), 'ticker', { enabled: true })
    // What every container does after the switch: reads the untrusted modules and starts the sandbox.
    await worker.reloadUntrustedModules()
    stop = await startBackground(worker, { holder: 'worker-1', clock, include: schedule => schedule.plugin === 'ticker' })

    // 00:15: the tick ran in its sandbox, through the bridge as the module.
    await advance(15 * 60_000, async () => expect((await kv('ticks'))?.counter).toBe(1))
    await advance(15 * 60_000, async () => expect((await kv('ticks'))?.counter).toBe(2))
    await advance(15 * 60_000, async () => expect((await kv('ticks'))?.counter).toBe(3))

    // 01:00: the report asked for email, which it was not given: refused, and the run failed.
    await advance(15 * 60_000, async () => expect((await kv('refused'))?.value).toBe('FORBIDDEN'))
    await vi.waitFor(async () => {
      const [logged] = await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.plugin, 'ticker'))
      expect(logged).toMatchObject({ source: 'job', scope: 'ticker.report' })
    }, { timeout: 10_000 })
    // On its health card as a trusted module's failed schedule is.
    await vi.waitFor(async () => expect((await installedModuleHealth({ ...admin(), cache: worker.redis.ports.cache }, 'ticker')).problems).toContainEqual({ kind: 'schedule', schedule: 'report' }))
    expect((await kv('ticks'))?.counter).toBe(4)

    // Switched off: its schedules leave the scheduler at the next reload, before its sandbox stops.
    await setModuleEnabled(admin(), 'ticker', { enabled: false })
    await worker.reloadUntrustedModules()
    await clock.advance(2 * 60 * 60_000)
    await new Promise(resolve => setTimeout(resolve, 500))
    expect((await kv('ticks'))?.counter).toBe(4)

    // On again, it runs again; removed, it never runs again.
    await setModuleEnabled(admin(), 'ticker', { enabled: true })
    await worker.reloadUntrustedModules()
    await advance(15 * 60_000, async () => expect((await kv('ticks'))?.counter).toBe(5))
    await removeUntrustedModule(admin(), 'ticker', { confirm: 'ticker' })
    await worker.reloadUntrustedModules()
    await clock.advance(2 * 60 * 60_000)
    await new Promise(resolve => setTimeout(resolve, 500))
    // Its kv went with it; nothing wrote it again.
    expect(await kv('ticks')).toBeUndefined()
  }, 120_000)
})
