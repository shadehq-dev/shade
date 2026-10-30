import { Worker, type ResourceLimits } from 'node:worker_threads'
import { checkAccessibility, type AccessibilityReport, type CheckInput } from '@shadestack/a11y'
import type { ServiceContext } from '../../../kernel/context'
import type { ThreadCheckResult, ThreadChecks } from '../../../kernel/ports'

/*
 * The accessibility check on publish (decisions 0013, 0016): `@shadestack/a11y`'s `checkAccessibility` on the server,
 * in a worker thread with a time budget, so a page that takes long to check never holds up the API, and a run past the
 * budget doesn't publish. The API makes the thread checks (`ServiceContext.checks`) with the thread entry of its
 * build (`accessibility-thread.ts`); scripts and tests without one check in this thread.
 */

/** The budget of one check on publish: 30 seconds (decision 0013). */
export const ACCESSIBILITY_BUDGET_MS = 30_000

/** What the thread is given and gives back: the input as plain data (a component library as a record, never a function). */
export interface AccessibilityThreadMessage {
  input: CheckInput
}

/**
 * What the thread posts back: its report, marked as such. A thread may post other messages first (Node's watch mode
 * posts each file a thread imports, `watch:import`, as the API runs in development); only this one is the answer.
 */
export interface AccessibilityThreadAnswer {
  type: 'accessibility-report'
  report: unknown
}

/** How many checks run at once in one API process, by default: the others wait their turn. */
export const ACCESSIBILITY_MAX_THREADS = 2

/** What one worker may use, by default (`worker_threads`' `resourceLimits`): past it, the worker stops and the check fails. */
export const ACCESSIBILITY_THREAD_LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 }

/**
 * Thread checks that start one worker thread per check from `threadUrl` (the API's build of
 * `accessibility-thread.ts`), stop it past the budget (`terminate`), and say how it ended. `execArgv`: the thread's
 * Node flags (by default the process's own, so a development server under `tsx` runs the TypeScript entry too).
 * - At most `maxThreads` run at once (default `ACCESSIBILITY_MAX_THREADS`); a check waits for its turn, and the budget
 *   counts from when it was asked for, so a check that waits past it is a timeout too.
 * - Each thread has `resourceLimits` (default `ACCESSIBILITY_THREAD_LIMITS`): one that runs out of memory stops, and
 *   the check fails.
 */
export function createThreadChecks(options: { threadUrl: URL, execArgv?: string[], maxThreads?: number, resourceLimits?: ResourceLimits }): ThreadChecks {
  const maxThreads = Math.max(1, options.maxThreads ?? ACCESSIBILITY_MAX_THREADS)
  const resourceLimits = options.resourceLimits ?? ACCESSIBILITY_THREAD_LIMITS
  let running = 0
  const waiting: (() => void)[] = []
  const nextTurn = () => {
    running--
    waiting.shift()?.()
  }
  return {
    accessibility: (input, { timeoutMs }) => new Promise<ThreadCheckResult<unknown>>((resolve) => {
      let settled = false
      let worker: Worker | undefined
      let holding = false
      const done = (result: ThreadCheckResult<unknown>) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (worker) void worker.terminate()
        if (holding) nextTurn()
        else if (waiting.includes(start)) waiting.splice(waiting.indexOf(start), 1)
        resolve(result)
      }
      const start = () => {
        if (settled) return
        running++
        holding = true
        try {
          worker = new Worker(options.threadUrl, { workerData: { input: input as CheckInput } satisfies AccessibilityThreadMessage, resourceLimits, ...(options.execArgv ? { execArgv: options.execArgv } : {}) })
        } catch (error) {
          done({ status: 'failed', error: error instanceof Error ? error.message.slice(0, 500) : 'The check\'s thread failed to start' })
          return
        }
        worker.on('message', (message: Partial<AccessibilityThreadAnswer> | null) => {
          if (message?.type === 'accessibility-report') done({ status: 'done', result: message.report })
        })
        worker.once('error', error => done({ status: 'failed', error: error instanceof Error ? error.message.slice(0, 500) : 'The check\'s thread failed' }))
        worker.once('exit', code => done({ status: 'failed', error: `The check's thread stopped (exit code ${code}) before it answered` }))
      }
      const timer = setTimeout(() => done({ status: 'timeout', timeoutMs }), timeoutMs)
      timer.unref?.()
      if (running < maxThreads) start()
      else waiting.push(start)
    })
  }
}

/** Thread checks in this thread, for scripts and tests: no budget can stop a check that runs here. */
export const inThreadChecks: ThreadChecks = {
  accessibility: async (input) => {
    try {
      return { status: 'done', result: checkAccessibility(input as CheckInput) }
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message.slice(0, 500) : 'The check failed' }
    }
  }
}

/** How a check on the server ended: its report, or past its budget, or failed (its thread stopped, a bug). */
export type ServerAccessibilityResult
  = | { status: 'done', report: AccessibilityReport }
    | { status: 'timeout', timeoutMs: number }
    | { status: 'failed', error: string }

/**
 * Checks a page's accessibility on the server (decision 0013; `@shadestack/plugin-sdk/server`): `checkAccessibility` in a
 * worker thread with a time budget (30 seconds by default), through the context's thread checks; without them (a
 * script, a test) in this thread. Never throws: a run past the budget is `timeout`, a thread that failed `failed`, and
 * the caller doesn't publish either. The input is plain data: give the component library as a record.
 */
export async function checkAccessibilityOnServer(ctx: Pick<ServiceContext, 'checks'>, input: CheckInput, options: { timeoutMs?: number } = {}): Promise<ServerAccessibilityResult> {
  const timeoutMs = options.timeoutMs ?? ACCESSIBILITY_BUDGET_MS
  const result = await (ctx.checks ?? inThreadChecks).accessibility(input, { timeoutMs })
  if (result.status !== 'done') return result
  const report = result.result as AccessibilityReport | null
  if (!report || !Array.isArray(report.errors) || !Array.isArray(report.warnings)) return { status: 'failed', error: 'The check gave no report' }
  return { status: 'done', report }
}
