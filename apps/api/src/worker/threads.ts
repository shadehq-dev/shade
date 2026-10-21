import type { ThreadFactory } from '@shadestack/core/services'
import type { ProcessThreadData } from '../process-thread'

/*
 * The process supervisor's worker threads (decision 0010 point 16): one `node:worker_threads` Worker per process, with
 * a V8 heap limit, heartbeats over its `MessagePort`, a graceful stop and a hard terminate.
 *
 * Scaffold (plugin platform, Phase 3): the signature only.
 */

export interface NodeThreadFactoryOptions {
  /** The worker thread entry (`process-thread.mjs` beside the server, its source under tsx). */
  entry: URL
  /** What every thread gets besides its plugin and process: config values, never the environment. */
  workerData: Omit<ProcessThreadData, 'plugin' | 'process'>
}

/** A `ThreadFactory` on `node:worker_threads`. */
export function nodeThreadFactory(options: NodeThreadFactoryOptions): ThreadFactory {
  void options
  // TODO(Dimitri): `new Worker(process-thread, { workerData, resourceLimits })`; heartbeat via `MessagePort`; `stop`,
  // `terminate` (plugin platform design §4.4: resourceLimits maxOldGenerationSizeMb memoryMb, maxYoungGenerationSizeMb
  // min(16, memoryMb / 4), stackSizeMb 4).
  throw new Error('Not built yet: nodeThreadFactory')
}
