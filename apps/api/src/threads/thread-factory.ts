import { Worker, type ResourceLimits } from 'node:worker_threads'
import { freeConnectionSlot, type ConnectionStatus, type ProcessThread, type ProcessThreadSpec, type ThreadFactory } from '@shadestack/core/services'
import type { ProcessThreadCommand, ProcessThreadData, ProcessThreadMessage } from './process-thread.ts'

/*
 * The process supervisor's worker threads (decision 0013 point 12; module platform design §4.4): one
 * `node:worker_threads` Worker per process, with a V8 heap limit, heartbeats over its `MessagePort`, a graceful stop
 * (`stop` posted: the thread aborts the process's signal) and a hard `terminate`, which stops even a busy loop. The
 * thread gets its config values in `workerData` and no environment: `config.ts` stays the only reader of it.
 *
 * `resourceLimits` caps the V8 heap only, not ArrayBuffers or native memory; a native crash in a thread takes the
 * worker container down, and the host's restart policy brings it back (the design's limits, said plainly).
 */

export interface NodeThreadFactoryOptions {
  /** The worker thread entry: `process-thread.mjs` beside the built server, or its source in development (Node strips the types). */
  entry: URL
  /** What every thread gets besides its module, process and lease token: config values, never the environment. */
  workerData: Omit<ProcessThreadData, 'plugin' | 'process' | 'leaseToken' | 'connectionSlots'>
  /** The threads' Node flags; by default the process's own, so a development server runs the source too. */
  execArgv?: string[]
}

/** A process's limits: its heap, a young generation of at most 16 MB (a quarter of the heap below that), a 4 MB stack. */
export function processResourceLimits(memoryMb: number): ResourceLimits {
  return { maxOldGenerationSizeMb: memoryMb, maxYoungGenerationSizeMb: Math.min(16, Math.max(1, Math.floor(memoryMb / 4))), stackSizeMb: 4 }
}

/** A process thread's own database pool (its `DATABASE_POOL_MAX`). */
export const THREAD_DATABASE_POOL_MAX = 2

/** How long an error from a thread may be before the status writer scrubs and cuts it. */
const ERROR_MAX = 2_000

/** What a thread that ended with an error says: out of memory in words, else the error's own message. */
function describeError(error: unknown, memoryMb: number): string {
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'ERR_WORKER_OUT_OF_MEMORY') {
    return `The process ran out of memory (its limit is ${memoryMb} MB)`
  }
  if (error instanceof Error) return `${error.name}: ${error.message}`.slice(0, ERROR_MAX)
  return String(error).slice(0, ERROR_MAX)
}

/** The threads of one module's processes at once that share its count of open connections (a slot each, and the total after them; decision 0014 point 13.3). */
const CONNECTION_SLOTS = 32

/** A `ThreadFactory` on `node:worker_threads`. */
export function nodeThreadFactory(options: NodeThreadFactoryOptions): ThreadFactory {
  /** Per module, the count its threads share, and which slots are taken. */
  const counts = new Map<string, { buffer: SharedArrayBuffer, taken: Set<number> }>()
  return (spec: ProcessThreadSpec): ProcessThread => {
    const count = counts.get(spec.plugin) ?? { buffer: new SharedArrayBuffer((CONNECTION_SLOTS + 1) * Int32Array.BYTES_PER_ELEMENT), taken: new Set<number>() }
    counts.set(spec.plugin, count)
    let slot = 0
    while (count.taken.has(slot)) slot++
    if (slot >= CONNECTION_SLOTS) throw new Error(`The ${spec.plugin} plugin has more than ${CONNECTION_SLOTS} processes running at once`)
    count.taken.add(slot)
    const data: ProcessThreadData = { ...options.workerData, plugin: spec.plugin, process: spec.process, leaseToken: spec.leaseToken ?? null, connectionSlots: { buffer: count.buffer, slot } }
    let worker: Worker
    try {
      worker = new Worker(options.entry, {
        workerData: data,
        resourceLimits: processResourceLimits(spec.memoryMb),
        // No environment: what the process needs comes in workerData.
        env: {},
        name: `shade process ${spec.plugin}:${spec.process}`,
        ...(options.execArgv ? { execArgv: options.execArgv } : {})
      })
    } catch (error) {
      // No thread, so no 'exit' to free the slot: freed here.
      freeConnectionSlot(new Int32Array(count.buffer), slot)
      count.taken.delete(slot)
      throw error
    }
    const listeners: (() => void)[] = []
    const connectionListeners: ((connections: ConnectionStatus[]) => void)[] = []
    let error: string | undefined
    let ended = false
    worker.on('message', (message: ProcessThreadMessage) => {
      if (message?.type === 'heartbeat' || message?.type === 'ready') {
        for (const listener of listeners) listener()
      } else if (message?.type === 'connections') {
        for (const listener of connectionListeners) listener(message.connections)
      } else if (message?.type === 'error' && error === undefined) {
        error = String(message.error).slice(0, ERROR_MAX)
      }
    })
    // An uncaught error, or running out of memory: comes before 'exit'.
    worker.on('error', (failure) => {
      error ??= describeError(failure, spec.memoryMb)
    })
    const exited = new Promise<{ code: number, error?: string }>((resolve) => {
      worker.once('exit', (code) => {
        ended = true
        // Its connections died with it: its slot of the module's count is free again.
        freeConnectionSlot(new Int32Array(count.buffer), slot)
        count.taken.delete(slot)
        resolve(error === undefined ? { code } : { code, error })
      })
    })
    return {
      exited,
      onHeartbeat(listener) {
        listeners.push(listener)
      },
      onConnections(listener) {
        connectionListeners.push(listener)
      },
      stop() {
        if (ended) return
        worker.postMessage({ type: 'stop' } satisfies ProcessThreadCommand)
      },
      async terminate() {
        if (ended) return
        await worker.terminate()
      }
    }
  }
}
