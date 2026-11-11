import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import type { ShadePlugin } from '@shadestack/core/plugins'
import { runWithRequestId } from '@shadestack/core/services'
import { registerPluginModules } from '../plugins/plugin-modules.ts'
import type { PluginEntry } from '../bootstrap/runtime.ts'

/*
 * The worker thread entry of a trusted plugin's thread task (decision 0010 point 26), built next to the server as
 * `task-thread.mjs` (scripts/build.mjs). The thread tasks (threads/task-threads.ts) start one per run. It registers
 * the plugin module hooks, imports the plugin's entry from those the API loaded at start (the trusted plugins only),
 * runs the task on its input and posts what it returned. Nothing else: no database, no context, no Redis, and no
 * environment (the thread gets an empty one); what the task needs comes in its input.
 */

/** What the thread tasks pass a thread (`workerData`). */
export interface TaskThreadData {
  plugin: string
  task: string
  input: unknown
  /** The request that asked for the task (decision 0033 point 1): the task runs in its async context. */
  requestId?: string
  /** The trusted plugins the API loaded at start: where each plugin's entry is. */
  plugins: readonly PluginEntry[]
  /** Where server packages are unpacked: the module hooks give them the API's own SDK, zod and drizzle. */
  packageRoots: readonly string[]
}

/** What a thread posts back: what the task returned, or why it failed. Marked, past other messages a thread may post. */
export type TaskThreadAnswer = { type: 'thread-task-result', result: unknown } | { type: 'thread-task-error', error: string }

/** Imports the plugin's entry and runs its task in this thread; resolves to the answer to post. */
export async function runTaskThread(data: TaskThreadData): Promise<TaskThreadAnswer> {
  try {
    if (data.packageRoots.length) registerPluginModules(data.packageRoots)
    const entry = data.plugins.find(candidate => candidate.name === data.plugin)
    if (!entry) throw new Error(`The ${data.plugin} plugin is not among the plugins this API loaded`)
    const plugin = ((await import(pathToFileURL(entry.entry).href)) as { default?: ShadePlugin }).default
    if (!plugin || plugin.name !== data.plugin) throw new Error(`${entry.entry} is not the ${data.plugin} plugin`)
    const tasks = plugin.threadTasks
    const task = tasks && Object.hasOwn(tasks, data.task) ? tasks[data.task] : undefined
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
