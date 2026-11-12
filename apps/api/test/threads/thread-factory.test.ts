import { describe, expect, it } from 'vitest'
import { nodeThreadFactory, processResourceLimits } from '../../src/threads/thread-factory.ts'

/*
 * The supervisor's worker threads on `node:worker_threads` (decision 0010 point 16; plugin platform design §4.4): each
 * process in a thread of its own with its heap limit and no environment, its heartbeats carried over its port, a
 * graceful stop and a terminate that stops even a busy loop. The threads here are small scripts of their own (data
 * URLs) that speak the process thread's messages; the API's own entry (`process-thread.ts`) has its own test.
 */

const script = (code: string) => new URL(`data:text/javascript,${encodeURIComponent(code)}`)
const factory = (code: string) => nodeThreadFactory({
  entry: script(code),
  workerData: { config: { DATABASE_URL: 'postgres://x' } as never, plugins: [], packageRoots: [] },
  execArgv: []
})
const spec = { plugin: 'readme-cards', process: 'presence', memoryMb: 64 }

describe('nodeThreadFactory', () => {
  it('gives a process its heap limit, its plugin and process, and no environment', async () => {
    expect(processResourceLimits(64)).toEqual({ maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 })
    expect(processResourceLimits(32)).toEqual({ maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 4 })
    // The script tells what it was given as its "error", then ends.
    const thread = factory(`import { parentPort, resourceLimits, workerData } from 'node:worker_threads'
      parentPort.postMessage({ type: 'error', error: JSON.stringify({ resourceLimits, env: Object.keys(process.env), plugin: workerData.plugin, process: workerData.process, leaseToken: workerData.leaseToken }) })
      process.exit(3)`)({ ...spec, leaseToken: 4 })
    const { code, error } = await thread.exited
    expect(code).toBe(3)
    expect(JSON.parse(error!)).toEqual({
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, codeRangeSizeMb: 0, stackSizeMb: 4 },
      env: [],
      plugin: 'readme-cards',
      process: 'presence',
      leaseToken: 4
    })
  })

  it('carries ready and heartbeats, posts stop to end it gracefully, and terminates one that ignores it', async () => {
    const polite = factory(`import { parentPort } from 'node:worker_threads'
      parentPort.postMessage({ type: 'ready' })
      const beat = setInterval(() => parentPort.postMessage({ type: 'heartbeat' }), 10)
      parentPort.on('message', (command) => { if (command.type === 'stop') { clearInterval(beat); process.exit(0) } })`)(spec)
    let beats = 0
    polite.onHeartbeat(() => beats++)
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(beats).toBeGreaterThan(2)
    polite.stop()
    expect(await polite.exited).toEqual({ code: 0 })
    // Stopping or terminating an ended thread does nothing.
    polite.stop()
    await polite.terminate()

    // A busy loop never reads its port: terminate stops it all the same.
    const busy = factory(`import { parentPort } from 'node:worker_threads'
      parentPort.postMessage({ type: 'ready' })
      for (;;) {}`)(spec)
    let ready = false
    busy.onHeartbeat(() => (ready = true))
    while (!ready) await new Promise(resolve => setTimeout(resolve, 10))
    busy.stop()
    await busy.terminate()
    expect((await busy.exited).code).toBe(1)
  })

  it('says a process that runs out of memory ran out of memory, and keeps a thrown error\'s message', async () => {
    const hungry = factory(`const kept = []
      for (;;) kept.push(new Array(100_000).fill('x'.repeat(10)))`)({ ...spec, memoryMb: 64 })
    expect(await hungry.exited).toEqual({ code: 1, error: 'The process ran out of memory (its limit is 64 MB)' })
    const thrown = factory('throw new TypeError(\'boom\')')(spec)
    expect(await thrown.exited).toEqual({ code: 1, error: 'TypeError: boom' })
  })

  it('frees the connection slot when a thread cannot be made, so failed starts never use up the plugin’s 32', async () => {
    const workerData: Record<string, unknown> = { config: { DATABASE_URL: 'postgres://x' }, plugins: [], packageRoots: [] }
    const make = nodeThreadFactory({ entry: script('process.exit(0)'), workerData: workerData as never, execArgv: [] })
    // A function cannot be sent to a thread: the Worker constructor throws (DataCloneError).
    workerData.unclonable = () => {}
    for (let i = 0; i < 33; i++) expect(() => make(spec)).toThrow(/could not be cloned/)
    delete workerData.unclonable
    expect((await make(spec).exited).code).toBe(0)
  })
})
