import { pluginOfContext, type ServiceContext } from '../context.ts'
import { currentRequestId } from '../log-context.ts'
import { span } from '../trace.ts'
import type { ThreadTaskResult } from '../ports.ts'
import { loadedThreadTask } from './loader.ts'

/*
 * Thread tasks (decision 0010 point 26): a trusted plugin runs one of its manifest's `threadTasks` in a worker thread
 * with a time and a memory budget, so slow work (the website's accessibility check) never holds up the API. The API
 * gives the context its `threadTasks` (apps/api/src/threads/task-threads.ts); without them (scripts, tests, a
 * process's thread) the task runs in this thread, where no budget can stop it.
 */

/** The longest a thread task may run: a minute. */
export const THREAD_TASK_MAX_TIMEOUT_MS = 60_000

/** A thread task's heap by default, and the most it may ask for, in MB. */
export const THREAD_TASK_MEMORY_MB = 256
export const THREAD_TASK_MAX_MEMORY_MB = 512

/** The least heap a thread task may ask for: the thread loads the plugin's entry, which takes about 30 MB of SHADE's code. */
export const THREAD_TASK_MIN_MEMORY_MB = 64

/** What an error says when it comes back from a task: its message, cut short. */
const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message.slice(0, 500) : fallback)

/**
 * Runs the calling plugin's thread task `task` on `input` (decision 0010 point 26): in a worker thread of its own with
 * `timeoutMs` (1 to 60 000) and `memoryMb` (64 to 512, 256 by default), through the context's `threadTasks`; without
 * them in this thread. `input` and the result cross as structured clones, in this thread too, so a task behaves the
 * same in both. Never throws for the task: a run past its budget is `timeout`, one that threw, ran out of memory or
 * returned what can't be cloned is `failed`. Throws for a call that can't be right: a context SHADE didn't make for a
 * plugin (`forPlugin`, `asPlugin`), a task the plugin's manifest doesn't have, or a budget out of range.
 */
export async function runThreadTask(ctx: ServiceContext, task: string, input: unknown, options: { timeoutMs: number, memoryMb?: number }): Promise<ThreadTaskResult> {
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw new Error('runThreadTask runs a plugin\'s own task: call it with the context SHADE gave the plugin')
  const run = loadedThreadTask(plugin, task)
  if (!run) throw new Error(`The ${plugin} plugin has no thread task named ${task} (a trusted plugin's manifest lists them in threadTasks)`)
  const { timeoutMs, memoryMb = THREAD_TASK_MEMORY_MB } = options
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > THREAD_TASK_MAX_TIMEOUT_MS) throw new Error(`A thread task's timeoutMs is a whole number from 1 to ${THREAD_TASK_MAX_TIMEOUT_MS}`)
  if (!Number.isInteger(memoryMb) || memoryMb < THREAD_TASK_MIN_MEMORY_MB || memoryMb > THREAD_TASK_MAX_MEMORY_MB) throw new Error(`A thread task's memoryMb is a whole number from ${THREAD_TASK_MIN_MEMORY_MB} to ${THREAD_TASK_MAX_MEMORY_MB}`)
  const requestId = ctx.requestId ?? currentRequestId()
  const execute = async (): Promise<ThreadTaskResult> => {
    if (ctx.threadTasks) return ctx.threadTasks.run({ plugin, task, input, timeoutMs, memoryMb, ...(requestId ? { requestId } : {}) })
    try {
      return { status: 'done', result: structuredClone(await run(structuredClone(input))) }
    } catch (error) {
      return { status: 'failed', error: errorText(error, 'The thread task failed') }
    }
  }
  // A span of the run (decision 0019 point 11.3); the thread itself exports nothing of its own yet.
  return span(`thread task ${task}`, { plugin, task }, async (current) => {
    const outcome = await execute()
    if (outcome.status !== 'done') current.fail(outcome.status)
    return outcome
  })
}
