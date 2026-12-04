import { Worker } from 'node:worker_threads'
import { metrics, type ThreadTaskResult, type ThreadTasks } from '@shadestack/core/services'
import { installedModules } from '@shadestack/core/installed'
import { processResourceLimits } from './thread-factory.ts'
import type { TaskThreadAnswer, TaskThreadData } from './task-thread.ts'

/*
 * Trusted modules' thread tasks (decision 0013 point 21): one `node:worker_threads` Worker per run, from the API's
 * thread entry (`task-thread.mjs`, or its source in development), with the run's heap limit and no environment, stopped
 * (`terminate`, which stops even a busy loop) once it answers or past its time budget. `resourceLimits` caps the V8
 * heap only, as for processes (thread-factory.ts).
 */

const installedModuleNames = () => installedModules().map(plugin => plugin.name)
const taskLabels = { plugin: installedModuleNames, task: { max: 100 } }
const tasksTotal = metrics.counter({
  name: 'shade_thread_tasks_total',
  help: 'Thread tasks of plugins by plugin, task and how they ended: done, failed or timeout.',
  labels: { ...taskLabels, outcome: ['done', 'failed', 'timeout'] }
})
const taskSeconds = metrics.histogram({
  name: 'shade_thread_task_duration_seconds',
  help: 'How long thread tasks took from the ask to the answer, by plugin and task.',
  labels: taskLabels,
  buckets: [0.05, 0.25, 1, 2.5, 5, 10, 30, 60]
})

/** How many thread tasks run at once in one API process, by default: the others wait their turn. */
export const THREAD_TASKS_AT_ONCE = 2

export interface ThreadTasksOptions {
  /** The thread entry: `task-thread.mjs` beside the built server, or its source in development (Node strips the types). */
  threadUrl: URL
  /** Where the trusted modules' entries are, read at each run: the API learns them once its modules have loaded. */
  workerData: () => Omit<TaskThreadData, 'plugin' | 'task' | 'input'>
  /** The threads' Node flags; by default the process's own, so a development server runs the source too. */
  execArgv?: string[]
  /** At most this many at once (default `THREAD_TASKS_AT_ONCE`). */
  maxThreads?: number
}

/** What a thread that failed says: out of memory in words, else its own message, cut short. */
function failure(error: unknown, memoryMb: number): string {
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'ERR_WORKER_OUT_OF_MEMORY') return `The thread task ran out of memory (its limit is ${memoryMb} MB)`
  return error instanceof Error ? error.message.slice(0, 500) : 'The thread task\'s thread failed'
}

/**
 * Thread tasks that start one worker thread per run and say how it ended.
 * - At most `maxThreads` run at once; a run waits for its turn, and its budget counts from when it was asked for, so a
 *   run that waits past it is a timeout too.
 * - A thread may post other messages before its answer (Node's watch mode posts each file a thread imports as the API
 *   runs in development); only the marked answer counts.
 */
export function createThreadTasks(options: ThreadTasksOptions): ThreadTasks {
  const maxThreads = Math.max(1, options.maxThreads ?? THREAD_TASKS_AT_ONCE)
  let running = 0
  const waiting: (() => void)[] = []
  const nextTurn = () => {
    running--
    waiting.shift()?.()
  }
  return {
    run: ({ plugin, task, input, timeoutMs, memoryMb, requestId }) => new Promise<ThreadTaskResult>((resolve) => {
      let settled = false
      const asked = performance.now()
      let worker: Worker | undefined
      let holding = false
      const done = (result: ThreadTaskResult) => {
        if (settled) return
        settled = true
        tasksTotal.inc({ plugin, task, outcome: result.status })
        taskSeconds.observe({ plugin, task }, (performance.now() - asked) / 1000)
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
          worker = new Worker(options.threadUrl, {
            workerData: { ...options.workerData(), plugin, task, input, ...(requestId ? { requestId } : {}) } satisfies TaskThreadData,
            resourceLimits: processResourceLimits(memoryMb),
            // No environment: what the task needs comes in its input.
            env: {},
            name: `shade thread task ${plugin}:${task}`,
            ...(options.execArgv ? { execArgv: options.execArgv } : {})
          })
        } catch (error) {
          // An input that can't be cloned, among others.
          done({ status: 'failed', error: failure(error, memoryMb) })
          return
        }
        worker.on('message', (message: Partial<TaskThreadAnswer> | null) => {
          if (message?.type === 'thread-task-result') done({ status: 'done', result: message.result })
          else if (message?.type === 'thread-task-error') done({ status: 'failed', error: String(message.error).slice(0, 500) })
        })
        worker.once('error', error => done({ status: 'failed', error: failure(error, memoryMb) }))
        worker.once('exit', code => done({ status: 'failed', error: `The thread task's thread stopped (exit code ${code}) before it answered` }))
      }
      const timer = setTimeout(() => done({ status: 'timeout', timeoutMs }), timeoutMs)
      timer.unref?.()
      if (running < maxThreads) start()
      else waiting.push(start)
    })
  }
}
