import '../../../modules/packages/packages/server/capabilities.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadModules } from '../../../exports/installed-all.ts'
import * as tables from '../../../exports/tables-all.ts'
import { asModule, inTransaction, systemContext, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../kernel/permissions.ts'
import { defineModule } from '../../../kernel/modules/define.ts'
import { moduleOwnedData } from '../../../kernel/modules/owned-data.ts'
import { setInstalledModuleSwitch } from '../../../kernel/modules/switch.ts'
import { conflict } from '../../../kernel/errors.ts'
import { cancelModuleJob, enqueueJob, failedJobsOf, setRoomCheck } from '../../../kernel/queue/module-jobs.ts'
import { assertRoom } from '../../../modules/operations/limits/server/index.ts'
import { runQueuedJobs } from '../../../kernel/queue/queue.ts'

/*
 * Modules' jobs (decision 0007 point 8.4): declared in the manifest with their parameters in the queue capability, asked
 * for with `enqueueJob` in the module's change, run later as the module's own actor; one that gave up counts against it.
 */

const ran: { actor: string | undefined, data: unknown, attempt: number }[] = []
let failing = false
const data = { purpose: 'Invoices to send later', personal: 'none' as const }
const shop = defineModule({
  name: 'shop',
  version: '1.0.0',
  description: 'Sends invoices later',
  capabilities: { queue: { queues: { invoice: { retries: 1, backoffMs: 1000, concurrency: 1 } }, data } },
  jobs: [{
    name: 'invoice',
    run: async (ctx, payload, job) => {
      if (failing) throw new Error('The bookkeeping package does not answer')
      ran.push({ actor: ctx.actor?.name, data: payload, attempt: job.attempt })
    }
  }]
})
const quiet = defineModule({ name: 'quiet', version: '1.0.0', description: 'Declares no queue' })

describe('plugins\' jobs (decision 0007 point 8)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([shop, quiet], { db: test.db, migrate: false, modulesDir: '.' })
  })
  afterAll(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    ran.length = 0
    failing = false
    setInstalledModuleSwitch(['shop', 'quiet'], ['shop', 'quiet'])
    await test.owner.delete(tables.queueOutbox)
  })
  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'cli' } as unknown as ServiceContext, 'queue')

  it('runs a job the plugin asked for in its change later, as the plugin\'s own actor, once it is due', async () => {
    const at = new Date(Date.now() + 3600_000)
    await inTransaction(asModule(ctx(), 'shop'), async (tx) => {
      await enqueueJob(tx, 'invoice', { order: 'A-1' }, { runAt: at, key: 'order:A-1' })
    })
    // The same key again replaces it; a job can be taken back.
    await enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'A-1', again: true }, { runAt: at, key: 'order:A-1' })
    await enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'B-2' }, { runAt: at, key: 'order:B-2' })
    expect(await cancelModuleJob(asModule(ctx(), 'shop'), 'invoice', 'order:B-2')).toBe(true)
    expect(await runQueuedJobs(ctx(), 1)).toEqual([])
    expect(await runQueuedJobs(ctx(), 1, new Date(at.getTime() + 1))).toEqual(['package:shop:invoice'])
    expect(ran).toEqual([{ actor: 'package:shop', data: { order: 'A-1', again: true }, attempt: 1 }])
  })

  it('moves a waiting job by its key to a new time, and cancels it by its key (E4 D6: scheduled publishes as keyed jobs)', async () => {
    const shopCtx = () => asModule(ctx(), 'shop')
    const nine = new Date(Date.now() + 3600_000)
    const ten = new Date(Date.now() + 2 * 3600_000)
    await enqueueJob(shopCtx(), 'invoice', { order: 'H-8', at: 'nine' }, { runAt: nine, key: 'order:H-8' })
    await enqueueJob(shopCtx(), 'invoice', { order: 'H-8', at: 'ten' }, { runAt: ten, key: 'order:H-8' })
    // One job, at the new time, with the new data.
    expect((await test.owner.select().from(tables.queueOutbox)).map(row => [row.key, row.runAt?.toISOString(), row.payload])).toEqual([['order:H-8', ten.toISOString(), { order: 'H-8', at: 'ten' }]])
    expect(await runQueuedJobs(ctx(), 1, new Date(nine.getTime() + 1))).toEqual([])
    expect(await runQueuedJobs(ctx(), 1, new Date(ten.getTime() + 1))).toEqual(['package:shop:invoice'])
    expect(ran).toEqual([{ actor: 'package:shop', data: { order: 'H-8', at: 'ten' }, attempt: 1 }])

    // Cancelled by its key: true once, then false (nothing waits under it), and nothing runs.
    ran.length = 0
    await enqueueJob(shopCtx(), 'invoice', { order: 'I-9' }, { runAt: nine, key: 'order:I-9' })
    expect(await cancelModuleJob(shopCtx(), 'invoice', 'order:I-9')).toBe(true)
    expect(await cancelModuleJob(shopCtx(), 'invoice', 'order:I-9')).toBe(false)
    expect(await runQueuedJobs(ctx(), 1, new Date(ten.getTime() + 1))).toEqual([])
    expect(ran).toEqual([])
  })

  it('counts a job that gave up against the plugin, and waits while the plugin is off', async () => {
    await enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'C-3' })
    failing = true
    await runQueuedJobs(ctx(), 1)
    await runQueuedJobs(ctx(), 2)
    expect(await failedJobsOf(test.db, 'shop', new Date(Date.now() - 60_000))).toBe(1)
    expect(await failedJobsOf(test.db, 'quiet', new Date(Date.now() - 60_000))).toBe(0)

    failing = false
    await enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'D-4' })
    setInstalledModuleSwitch(['shop', 'quiet'], ['quiet'])
    await runQueuedJobs(ctx(), 1)
    expect(ran).toEqual([])
    setInstalledModuleSwitch(['shop', 'quiet'], ['shop', 'quiet'])
    await runQueuedJobs(ctx(), 2)
    expect(ran).toMatchObject([{ data: { order: 'D-4' }, attempt: 2 }])
  })

  it('forgets a plugin\'s jobs not finished when it is uninstalled, so none waits for a queue that is gone', async () => {
    await enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'E-5' })
    await runQueuedJobs(ctx(), 1)
    await enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'F-6' }, { runAt: new Date(Date.now() + 3600_000) })
    await enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'G-7' })
    await test.owner.insert(tables.queueOutbox).values({ queue: 'package:shopping:sync', payload: {} })
    const jobs = moduleOwnedData().find(owned => owned.key === 'jobs')!
    expect(await jobs.forget(test.db, 'shop')).toEqual({ queuedJobs: 2 })
    // The finished one stays for its retention (the health card counts it); another module's jobs stay.
    expect((await test.owner.select().from(tables.queueOutbox)).map(row => [row.queue, row.outcome]).sort()).toEqual([['package:shop:invoice', 'done'], ['package:shopping:sync', null]])
  })

  it('refuses core\'s own contexts, a plugin without the capability, and a job the manifest does not have', async () => {
    await expect(enqueueJob(ctx(), 'invoice', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(enqueueJob(asModule(ctx(), 'quiet'), 'invoice', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(enqueueJob(asModule(ctx(), 'shop'), 'refund', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('asks the room check the limits part sets before writing a job, and refuses one while none is set', async () => {
    const asked: string[] = []
    try {
      setRoomCheck(null)
      await expect(enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'R-1' })).rejects.toThrow('No room check is installed')
      setRoomCheck(async (_db, limit) => {
        asked.push(limit)
        throw conflict({ key: 'limits.errors.queued-jobs' }, 'The instance has as many queued jobs as it may')
      })
      await expect(enqueueJob(asModule(ctx(), 'shop'), 'invoice', { order: 'R-1' })).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(asked).toEqual(['queued-jobs'])
      expect(await test.owner.select().from(tables.queueOutbox)).toEqual([])
    } finally {
      setRoomCheck((db, limit) => assertRoom({ db }, limit))
    }
  })

  it('refuses jobs without their parameters, parameters without a job, and odd jobs', async () => {
    const plugin = (jobs: unknown, queues: Record<string, unknown> | undefined) => ({
      name: 'odd', version: '1.0.0', description: 'Odd jobs',
      ...(queues ? { capabilities: { queue: { queues, data } } } : {}),
      jobs
    }) as never
    for (const [jobs, queues, problem] of [
      [[{ name: 'invoice', run: async () => {} }], undefined, 'jobs need the queue capability'],
      [[{ name: 'invoice', run: async () => {} }], { refund: { retries: 1, backoffMs: 1000, concurrency: 1 } }, 'job "invoice" has no parameters'],
      [[{ name: 'invoice', run: async () => {}, retries: 3 }], { invoice: { retries: 1, backoffMs: 1000, concurrency: 1 } }, 'has keys SHADE does not know: retries'],
      [[{ name: 'invoice' }], { invoice: { retries: 1, backoffMs: 1000, concurrency: 1 } }, 'each job must be'],
      [[{ name: 'invoice', run: async () => {} }, { name: 'invoice', run: async () => {} }], { invoice: { retries: 1, backoffMs: 1000, concurrency: 1 } }, 'invoice']
    ] as const) {
      await expect(loadModules([plugin(jobs, queues as never)], { db: test.db, migrate: false, modulesDir: '.' })).rejects.toThrow(problem)
    }
    // The catalog stays as it was.
    await loadModules([shop, quiet], { db: test.db, migrate: false, modulesDir: '.' })
  })
})
