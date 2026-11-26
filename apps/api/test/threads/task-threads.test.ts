import { describe, expect, it } from 'vitest'
import { createThreadTasks } from '../../src/threads/task-threads.ts'

/*
 * Trusted plugins' thread tasks on `node:worker_threads` (decision 0013 point 21): one thread per run with its heap
 * limit and no environment, stopped past its budget, and how it ended said plainly; never more than `maxThreads` at
 * once. The threads here are small scripts of their own (data URLs) that speak the task thread's messages; the API's
 * own entry (`task-thread.ts`) has its own test, and the website plugin's browser tests run it in a thread.
 */

const script = (code: string) => new URL(`data:text/javascript,${encodeURIComponent(code)}`)
const tasks = (code: string, maxThreads?: number) => createThreadTasks({
  threadUrl: script(code),
  workerData: () => ({ plugins: [], packageRoots: [] }),
  execArgv: [],
  ...(maxThreads ? { maxThreads } : {})
})
const run = { plugin: 'readme-cards', task: 'count', input: { n: 1 }, timeoutMs: 10_000, memoryMb: 64 }

describe('createThreadTasks', () => {
  it('gives the thread its plugin, task, input and heap limit, and no environment, and gives back what it answers', async () => {
    const answer = await tasks(`import { parentPort, resourceLimits, workerData } from 'node:worker_threads'
parentPort.postMessage({ type: 'thread-task-result', result: { resourceLimits, env: Object.keys(process.env), plugin: workerData.plugin, task: workerData.task, input: workerData.input } })`).run(run)
    expect(answer).toEqual({
      status: 'done',
      result: { resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, codeRangeSizeMb: 0, stackSizeMb: 4 }, env: [], plugin: 'readme-cards', task: 'count', input: { n: 1 } }
    })
  })

  it('waits for the answer past other messages a thread posts first, as under the API\'s watch mode in development', async () => {
    expect(await tasks(`import { parentPort } from 'node:worker_threads'
parentPort.postMessage({ 'watch:import': ['node:worker_threads'] })
parentPort.postMessage({ type: 'thread-task-result', result: 7 })`).run(run)).toEqual({ status: 'done', result: 7 })
  })

  it('stops a thread past its budget, and says so', async () => {
    const started = Date.now()
    expect(await tasks('for (;;) {}').run({ ...run, timeoutMs: 200 })).toEqual({ status: 'timeout', timeoutMs: 200 })
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('says a run failed when the task failed, the thread threw, ended without an answer, ran out of memory, or the input can\'t cross', async () => {
    expect(await tasks(`import { parentPort } from 'node:worker_threads'
parentPort.postMessage({ type: 'thread-task-error', error: 'no such task' })`).run(run)).toEqual({ status: 'failed', error: 'no such task' })
    expect(await tasks('throw new Error(\'boom\')').run(run)).toMatchObject({ status: 'failed', error: expect.stringContaining('boom') })
    expect(await tasks('process.exit(3)').run(run)).toEqual({ status: 'failed', error: 'The thread task\'s thread stopped (exit code 3) before it answered' })
    expect(await tasks('const kept = []; for (;;) kept.push(new Array(100_000).fill(Math.random()))').run({ ...run, timeoutMs: 30_000 }))
      .toEqual({ status: 'failed', error: 'The thread task ran out of memory (its limit is 64 MB)' })
    expect(await tasks('').run({ ...run, input: { f: () => 1 } })).toMatchObject({ status: 'failed' })
  })

  it('runs at most maxThreads at once; the others wait their turn within their own budget', async () => {
    // Each thread counts itself in while it runs (shared memory: running now, the most seen at once, started so far)
    // and keeps the most seen. It answers 300 ms after a second thread is in, or after it started as the last of five:
    // a thread can take longer than that to start under load, and two must overlap for the count to show the limit.
    const counter = new SharedArrayBuffer(12)
    const counting = tasks(`import { parentPort, workerData } from 'node:worker_threads'
const seen = new Int32Array(workerData.input.counter)
const now = Atomics.add(seen, 0, 1) + 1
const started = Atomics.add(seen, 2, 1) + 1
for (let most = Atomics.load(seen, 1); now > most; most = Atomics.load(seen, 1)) if (Atomics.compareExchange(seen, 1, most, now) === most) break
const joined = setInterval(() => {
  if (Atomics.load(seen, 0) < 2 && started < 5) return
  clearInterval(joined)
  setTimeout(() => {
    Atomics.sub(seen, 0, 1)
    parentPort.postMessage({ type: 'thread-task-result', result: null })
  }, 300)
}, 10)`, 2)
    const results = await Promise.all(Array.from({ length: 5 }, () => counting.run({ ...run, input: { counter }, timeoutMs: 20_000 })))
    expect(results.map(result => result.status)).toEqual(['done', 'done', 'done', 'done', 'done'])
    expect(new Int32Array(counter)[1]).toBe(2)
    // A run that waits for its turn past its budget is a timeout, and the slot it would have taken stays free.
    const one = tasks('setTimeout(() => {}, 600)', 1)
    const first = one.run({ ...run, timeoutMs: 400 })
    expect(await one.run({ ...run, timeoutMs: 100 })).toEqual({ status: 'timeout', timeoutMs: 100 })
    expect(await first).toEqual({ status: 'timeout', timeoutMs: 400 })
  })
})
