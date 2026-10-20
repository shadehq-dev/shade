import { Worker } from 'node:worker_threads'
import { checkAccessibility, type AccessibilityReport, type CheckInput } from '@shadestack/a11y'
import type { ServiceContext } from '../../../platform/context'
import type { WorkerCheckResult, WorkerChecks } from '../../../platform/ports'

/*
 * The accessibility check on publish (decisions 0065, 0059): `@shadestack/a11y`'s `checkAccessibility` on the server,
 * in a worker thread with a time budget, so a page that takes long to check never holds up the API, and a run past the
 * budget doesn't publish. The API makes the worker checks (`ServiceContext.checks`) with the worker script of its
 * build (`accessibility-worker.ts`); scripts and tests without one check in this thread.
 */

/** The budget of one check on publish: 30 seconds (decision 0059). */
export const ACCESSIBILITY_BUDGET_MS = 30_000

/** What the worker is given and gives back: the input as plain data (a component library as a record, never a function). */
export interface AccessibilityWorkerMessage {
  input: CheckInput
}

/**
 * Worker checks that start one worker thread per check from `workerUrl` (the API's build of
 * `accessibility-worker.ts`), stop it past the budget (`terminate`), and say how it ended. `execArgv`: the worker's
 * Node flags (by default the process's own, so a development server under `tsx` runs the TypeScript worker too).
 */
export function createWorkerChecks(options: { workerUrl: URL, execArgv?: string[] }): WorkerChecks {
  return {
    accessibility: (input, { timeoutMs }) => new Promise<WorkerCheckResult<unknown>>((resolve) => {
      let settled = false
      const done = (result: WorkerCheckResult<unknown>) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        void worker.terminate()
        resolve(result)
      }
      const worker = new Worker(options.workerUrl, { workerData: { input: input as CheckInput } satisfies AccessibilityWorkerMessage, ...(options.execArgv ? { execArgv: options.execArgv } : {}) })
      const timer = setTimeout(() => done({ status: 'timeout', timeoutMs }), timeoutMs)
      timer.unref?.()
      worker.once('message', (report: unknown) => done({ status: 'done', result: report }))
      worker.once('error', error => done({ status: 'failed', error: error instanceof Error ? error.message.slice(0, 500) : 'The worker failed' }))
      worker.once('exit', code => done({ status: 'failed', error: `The worker stopped (exit code ${code}) before it answered` }))
    })
  }
}

/** Worker checks in this thread, for scripts and tests: no budget can stop a check that runs here. */
export const inThreadChecks: WorkerChecks = {
  accessibility: async (input) => {
    try {
      return { status: 'done', result: checkAccessibility(input as CheckInput) }
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message.slice(0, 500) : 'The check failed' }
    }
  }
}

/** How a check on the server ended: its report, or past its budget, or failed (the worker stopped, a bug). */
export type ServerAccessibilityResult
  = | { status: 'done', report: AccessibilityReport }
    | { status: 'timeout', timeoutMs: number }
    | { status: 'failed', error: string }

/**
 * Checks a page's accessibility on the server (decision 0059; `@shadestack/plugin-sdk/server`): `checkAccessibility` in a
 * worker thread with a time budget (30 seconds by default), through the context's worker checks; without them (a
 * script, a test) in this thread. Never throws: a run past the budget is `timeout`, a worker that failed `failed`, and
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
