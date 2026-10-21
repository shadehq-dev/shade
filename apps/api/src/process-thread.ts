/*
 * The worker thread entry of a plugin's process (decision 0010 point 16), built next to `accessibility-worker.mjs`
 * once it is built (`scripts/build.mjs` adds the entry then). `config.ts` stays the only reader of the environment:
 * the thread gets its config values in `workerData`.
 *
 * Scaffold (plugin platform, Phase 3): the types and the entry's signature; nothing runs at import.
 */

/** What the supervisor's thread factory passes a thread (`workerData`). */
export interface ProcessThreadData {
  plugin: string
  process: string
  databaseUrl: string
  /** The thread's own pool: 2 connections. */
  databasePoolMax: number
  redisUrl: string
  /** The folder the plugin's package was unpacked to. */
  packageDir: string
}

/** Messages a thread posts to the supervisor. */
export type ProcessThreadMessage = { type: 'heartbeat' } | { type: 'ready' } | { type: 'error', error: string }

/** Messages the supervisor posts to a thread. */
export type ProcessThreadCommand = { type: 'stop' }

/** Runs the process in this thread until it is told to stop. */
export async function runProcessThread(data: ProcessThreadData, post: (message: ProcessThreadMessage) => void): Promise<void> {
  void [data, post]
  // TODO(Dimitri): Register module hooks, import the plugin, find the process, build the context (`asPlugin`, today
  // `asPluginItself`; own pool max 2), run with signal, post heartbeat every 5 s (plugin platform design §4.4, thread
  // entry).
  throw new Error('Not built yet: runProcessThread')
}
