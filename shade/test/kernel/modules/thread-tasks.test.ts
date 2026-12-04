import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { asModule, forModule, type ServiceContext } from '../../../kernel/context.ts'
import { runWithRequestId } from '../../../kernel/log-context.ts'
import type { ThreadTaskRun, ThreadTasks } from '../../../kernel/ports.ts'
import type { ShadeModule } from '../../../kernel/modules/define.ts'
import { loadModules, validateModule } from '../../../exports/installed-all.ts'
import { runThreadTask } from '../../../kernel/modules/thread-tasks.ts'
import { recordSpans } from '../../testing/trace.ts'
import taskProbe from '../../testing/fixtures/modules/task-probe/module.ts'

/*
 * Thread tasks (decision 0013 point 21): a trusted module's own work, run through the context's port with a time and a
 * memory budget, or in this thread without one. The API's port (one worker thread per run) is tested in
 * apps/api/test/threads.
 */

const modulesDir = fileURLToPath(new URL('../../testing/fixtures/modules', import.meta.url))
const unusedDb = {} as never
const base = { db: unusedDb, actor: null, via: 'cli' } as unknown as ServiceContext
const plugin = (extra: Partial<ShadeModule>): ShadeModule => ({ name: 'tasks-check', version: '1.0.0', description: 'Test plugin', ...extra })

describe('thread tasks in the manifest', () => {
  it('are for trusted plugins only: a record of functions under short names', () => {
    const double = (input: unknown) => input
    expect(() => validateModule(plugin({ threadTasks: { double } }))).not.toThrow()
    expect(() => validateModule(plugin({ threadTasks: { double } }), 'untrusted')).toThrow(/threadTasks are for trusted plugins only/)
    expect(() => validateModule(plugin({ threadTasks: [double] as never }))).toThrow(/threadTasks must be a record of functions/)
    expect(() => validateModule(plugin({ threadTasks: { double: 'no' as never } }))).toThrow(/thread task "double" must be a function/)
    expect(() => validateModule(plugin({ threadTasks: { 'Tasks Check': double } }))).toThrow(/thread task "Tasks Check" must be a short key/)
  })
})

describe('runThreadTask', () => {
  beforeAll(async () => {
    await loadModules([taskProbe], { db: unusedDb, migrate: false, modulesDir })
  })
  afterAll(async () => {
    await loadModules([], { db: unusedDb, migrate: false, modulesDir })
  })

  const own = (ctx: ServiceContext = base) => asModule(ctx, 'task-probe')

  it('runs the calling plugin\'s task in this thread without the port: what it returned, or why it failed', async () => {
    expect(await runThreadTask(own(), 'double', { n: 21 }, { timeoutMs: 1_000 })).toEqual({ status: 'done', result: { doubled: 42 } })
    // forModule's contexts are the module's too (a publish check, a route).
    expect(await runThreadTask(forModule(base, 'task-probe'), 'double', { n: 1 }, { timeoutMs: 1_000 })).toEqual({ status: 'done', result: { doubled: 2 } })
    expect(await runThreadTask(own(), 'fail', null, { timeoutMs: 1_000 })).toEqual({ status: 'failed', error: 'The task failed on purpose' })
  })

  it('runs each task in a span with the plugin and the task, failed when the task did not finish (decision 0018 point 11.3)', async () => {
    const recording = recordSpans()
    try {
      await runThreadTask(own(), 'double', { n: 21 }, { timeoutMs: 1_000 })
      await runThreadTask(own(), 'fail', null, { timeoutMs: 1_000 })
      expect(recording.spans.map(span => [span.name, span.attributes, span.failed])).toEqual([
        ['thread task double', { plugin: 'task-probe', task: 'double' }, false],
        ['thread task fail', { plugin: 'task-probe', task: 'fail' }, true]
      ])
    } finally {
      recording.restore()
    }
  })

  it('clones the input and the result in this thread too, so what can\'t cross to a thread fails here as well', async () => {
    expect(await runThreadTask(own(), 'fn', null, { timeoutMs: 1_000 })).toMatchObject({ status: 'failed' })
    expect(await runThreadTask(own(), 'double', { n: 1, f: () => 1 }, { timeoutMs: 1_000 })).toMatchObject({ status: 'failed' })
  })

  it('hands the run to the context\'s port with the plugin core made the context for and the budget, 256 MB by default', async () => {
    const runs: ThreadTaskRun[] = []
    const threadTasks: ThreadTasks = {
      run: async (run) => {
        runs.push(run)
        return { status: 'timeout', timeoutMs: run.timeoutMs }
      }
    }
    expect(await runThreadTask(own({ ...base, threadTasks }), 'double', { n: 2 }, { timeoutMs: 500 })).toEqual({ status: 'timeout', timeoutMs: 500 })
    expect(await runThreadTask(own({ ...base, threadTasks }), 'double', { n: 3 }, { timeoutMs: 60_000, memoryMb: 512 })).toEqual({ status: 'timeout', timeoutMs: 60_000 })
    // Asked in a request, the run carries its id to the thread (decision 0018 point 11.1).
    await runWithRequestId('req-task', () => runThreadTask(own({ ...base, threadTasks }), 'double', { n: 4 }, { timeoutMs: 500 }))
    expect(runs).toEqual([
      { plugin: 'task-probe', task: 'double', input: { n: 2 }, timeoutMs: 500, memoryMb: 256 },
      { plugin: 'task-probe', task: 'double', input: { n: 3 }, timeoutMs: 60_000, memoryMb: 512 },
      { plugin: 'task-probe', task: 'double', input: { n: 4 }, timeoutMs: 500, memoryMb: 256, requestId: 'req-task' }
    ])
  })

  it('throws for a call that can\'t be right: no plugin\'s context, a task the manifest lacks, a budget out of range', async () => {
    // A context the module made up, naming a module, is no module's: `ctx.plugin` is only a property.
    await expect(runThreadTask({ ...base, plugin: 'task-probe' }, 'double', {}, { timeoutMs: 1_000 })).rejects.toThrow(/context SHADE gave the plugin/)
    await expect(runThreadTask(own(), 'missing', {}, { timeoutMs: 1_000 })).rejects.toThrow(/no thread task named missing/)
    // Another module's context finds only that module's tasks.
    await expect(runThreadTask(asModule(base, 'other'), 'double', {}, { timeoutMs: 1_000 })).rejects.toThrow(/The other plugin has no thread task named double/)
    for (const timeoutMs of [0, 60_001, 1.5]) await expect(runThreadTask(own(), 'double', {}, { timeoutMs })).rejects.toThrow(/timeoutMs is a whole number from 1 to 60000/)
    for (const memoryMb of [63, 513]) await expect(runThreadTask(own(), 'double', {}, { timeoutMs: 1_000, memoryMb })).rejects.toThrow(/memoryMb is a whole number from 64 to 512/)
  })
})
