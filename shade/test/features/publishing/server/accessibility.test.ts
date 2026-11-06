import { describe, expect, it } from 'vitest'
import { ACCESSIBILITY_BUDGET_MS, checkAccessibilityOnServer, createThreadChecks, inThreadChecks } from '../../../../features/publishing/server/accessibility'

/*
 * The accessibility check on the server (decision 0013): in a worker thread with a 30-second budget, so a page that
 * takes long to check never holds up the API; a run past the budget, or one that stopped, is said so and never
 * passes as a report. The workers here are small scripts of their own (data URLs); the API's own worker
 * (`accessibility-thread.ts`, built as dist/accessibility-thread.mjs) runs `checkAccessibility`, which the website
 * plugin's tests and its browser tests go through.
 */

const script = (code: string) => new URL(`data:text/javascript,${encodeURIComponent(code)}`)
const input = { page: { id: 'p', tree: { version: 2, nodes: [] } }, layout: { main: true }, components: {}, languages: { default: 'nl', others: [] } }

describe('the accessibility check on the server', () => {
  it('has a budget of 30 seconds', () => {
    expect(ACCESSIBILITY_BUDGET_MS).toBe(30_000)
  })

  it('gives the report a thread posts, with the input it was given', async () => {
    const checks = createThreadChecks({ threadUrl: script(`import { parentPort, workerData } from 'node:worker_threads'
parentPort.postMessage({ type: 'accessibility-report', report: { errors: [], warnings: [{ rule: 'seen', message: workerData.input.page.id }] } })`) })
    expect(await checkAccessibilityOnServer({ checks }, input as never)).toEqual({ status: 'done', report: { errors: [], warnings: [{ rule: 'seen', message: 'p' }] } })
  })

  it('waits for the report past other messages a thread posts first, as under the API\'s watch mode in development', async () => {
    const checks = createThreadChecks({ threadUrl: script(`import { parentPort } from 'node:worker_threads'
parentPort.postMessage({ 'watch:import': ['node:worker_threads'] })
parentPort.postMessage({ type: 'accessibility-report', report: { errors: [], warnings: [] } })`) })
    expect(await checkAccessibilityOnServer({ checks }, input as never)).toEqual({ status: 'done', report: { errors: [], warnings: [] } })
  })

  it('stops a thread past its budget, and says so', async () => {
    const checks = createThreadChecks({ threadUrl: script('setInterval(() => {}, 1000)') })
    const started = Date.now()
    expect(await checkAccessibilityOnServer({ checks }, input as never, { timeoutMs: 200 })).toEqual({ status: 'timeout', timeoutMs: 200 })
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('says a thread failed when it throws, exits without an answer, or answers with no report', async () => {
    const thrown = await checkAccessibilityOnServer({ checks: createThreadChecks({ threadUrl: script('throw new Error(\'boom\')') }) }, input as never)
    expect(thrown).toMatchObject({ status: 'failed', error: expect.stringContaining('boom') })
    const exited = await checkAccessibilityOnServer({ checks: createThreadChecks({ threadUrl: script('process.exit(3)') }) }, input as never)
    expect(exited).toEqual({ status: 'failed', error: 'The check\'s thread stopped (exit code 3) before it answered' })
    const odd = await checkAccessibilityOnServer({ checks: createThreadChecks({ threadUrl: script(`import { parentPort } from 'node:worker_threads'
parentPort.postMessage({ type: 'accessibility-report', report: { errors: 'none' } })`) }) }, input as never)
    expect(odd).toEqual({ status: 'failed', error: 'The check gave no report' })
  })

  it('runs at most maxThreads checks at once; the others wait their turn within their own budget', async () => {
    // Each worker counts itself in while it runs (shared memory), keeps the most seen at once, and answers after 300 ms.
    const counter = new SharedArrayBuffer(8)
    const checks = createThreadChecks({ maxThreads: 2, threadUrl: script(`import { parentPort, workerData } from 'node:worker_threads'
const seen = new Int32Array(workerData.input.counter)
const now = Atomics.add(seen, 0, 1) + 1
for (let most = Atomics.load(seen, 1); now > most; most = Atomics.load(seen, 1)) if (Atomics.compareExchange(seen, 1, most, now) === most) break
setTimeout(() => {
  Atomics.sub(seen, 0, 1)
  parentPort.postMessage({ type: 'accessibility-report', report: { errors: [], warnings: [] } })
}, 300)`) })
    const results = await Promise.all(Array.from({ length: 5 }, () => checkAccessibilityOnServer({ checks }, { ...input, counter } as never, { timeoutMs: 20_000 })))
    expect(results.map(result => result.status)).toEqual(['done', 'done', 'done', 'done', 'done'])
    expect(new Int32Array(counter)[1]).toBe(2)
    // A check that waits for its turn past its budget is a timeout, and the slot it would have taken stays free.
    const one = createThreadChecks({ maxThreads: 1, threadUrl: script('setTimeout(() => {}, 600)') })
    const first = checkAccessibilityOnServer({ checks: one }, input as never, { timeoutMs: 400 })
    expect(await checkAccessibilityOnServer({ checks: one }, input as never, { timeoutMs: 100 })).toEqual({ status: 'timeout', timeoutMs: 100 })
    expect(await first).toEqual({ status: 'timeout', timeoutMs: 400 })
  })

  it('gives each thread limits on its memory', async () => {
    const checks = createThreadChecks({ threadUrl: script(`import { parentPort, resourceLimits } from 'node:worker_threads'
parentPort.postMessage({ type: 'accessibility-report', report: { errors: [], warnings: [{ rule: 'limits', message: JSON.stringify(resourceLimits) }] } })`) })
    const result = await checkAccessibilityOnServer({ checks }, input as never)
    const limits = JSON.parse((result as { report: { warnings: { message: string }[] } }).report.warnings[0]!.message) as Record<string, number>
    expect(limits).toMatchObject({ maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 })
  })

  it('checks in this thread without thread checks (scripts, tests), with the real checker', async () => {
    const page = { id: 'p', tree: { version: 2, nodes: [{ id: 'img', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: '/a.jpg' } } }] } }
    const result = await checkAccessibilityOnServer({}, { ...input, page } as never)
    expect(result).toMatchObject({ status: 'done', report: { errors: [expect.objectContaining({ rule: 'image-alt' })] } })
    expect(await checkAccessibilityOnServer({ checks: inThreadChecks }, input as never)).toMatchObject({ status: 'done' })
  })
})
