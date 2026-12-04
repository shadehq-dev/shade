import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import { threadTaskOf, type ShadeModule } from '@shadestack/core/installed'
import { runWithRequestId } from '@shadestack/core/services'
import { registerPackageImports } from '../installed/package-imports.ts'
import type { ModuleEntry } from '../bootstrap/runtime.ts'

/*
 * The worker thread entry of a trusted module's thread task (decision 0013 point 21), built next to the server as
 * `task-thread.mjs` (scripts/build.mjs). The thread tasks (threads/task-threads.ts) start one per run. It registers
 * the module module hooks, imports the module's entry from those the API loaded at start (the trusted modules only),
 * runs the task on its input and posts what it returned. Nothing else: no database, no context, no Redis, and no
 * environment (the thread gets an empty one); what the task needs comes in its input.
 */

/** What the thread tasks pass a thread (`workerData`). */
export interface TaskThreadData {
  plugin: string
  task: string
  input: unknown
  /** The request that asked for the task (decision 0018 point 11.1): the task runs in its async context. */
  requestId?: string
  /** The trusted modules the API loaded at start: where each module's entry is. */
  plugins: readonly ModuleEntry[]
  /** Where server packages are unpacked: the module hooks give them the API's own SDK, zod and drizzle. */
  packageRoots: readonly string[]
}

/** What a thread posts back: what the task returned, or why it failed. Marked, past other messages a thread may post. */
export type TaskThreadAnswer = { type: 'thread-task-result', result: unknown } | { type: 'thread-task-error', error: string }

/** Imports the module's entry and runs its task in this thread; resolves to the answer to post. */
export async function runTaskThread(data: TaskThreadData): Promise<TaskThreadAnswer> {
  try {
    if (data.packageRoots.length) registerPackageImports(data.packageRoots)
    const entry = data.plugins.find(candidate => candidate.name === data.plugin)
    if (!entry) throw new Error(`The ${data.plugin} plugin is not among the plugins this API loaded`)
    const plugin = ((await import(pathToFileURL(entry.entry).href)) as { default?: ShadeModule }).default
    if (!plugin || plugin.name !== data.plugin) throw new Error(`${entry.entry} is not the ${data.plugin} plugin`)
    const task = threadTaskOf(plugin, data.task)
    if (typeof task !== 'function') throw new Error(`The ${data.plugin} plugin has no thread task named ${data.task}`)
    const run = () => task(data.input)
    return { type: 'thread-task-result', result: await (data.requestId ? runWithRequestId(data.requestId, run) : run()) }
  } catch (error) {
    return { type: 'thread-task-error', error: error instanceof Error ? error.message.slice(0, 500) : 'The thread task failed' }
  }
}

// Started by the thread tasks: runs and posts the answer; the thread tasks stop the thread once it is there. A result
// that can't be cloned throws in postMessage, which ends the thread with an error: the run is `failed`.
if (!isMainThread && parentPort && (workerData as Partial<TaskThreadData> | null)?.task) {
  parentPort.postMessage(await runTaskThread(workerData as TaskThreadData))
}
