import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runTaskThread, type TaskThreadData } from '../../src/threads/task-thread.ts'

/*
 * A trusted plugin's thread task in its worker thread (decision 0010 point 26): the thread imports the plugin's entry
 * from the plugins the API loaded at start, runs the task on its input and answers with what it returned, or why it
 * failed. Run here in the test's thread (`runTaskThread`), with core's task-probe fixture.
 */

const fixture = fileURLToPath(new URL('../../../../shade/test/testing/fixtures/plugins/task-probe', import.meta.url))
const data = (task: string, extra: Partial<TaskThreadData> = {}): TaskThreadData => ({
  plugin: 'task-probe',
  task,
  input: { n: 4 },
  plugins: [{ name: 'task-probe', dir: fixture, entry: `${fixture}/plugin.ts` }],
  packageRoots: [],
  ...extra
})

describe('runTaskThread', () => {
  it('imports the plugin\'s entry and answers with what its task returned', async () => {
    expect(await runTaskThread(data('double'))).toEqual({ type: 'thread-task-result', result: { doubled: 8 } })
  })

  it('answers with why it failed: the task threw, the manifest has no such task, the plugin isn\'t one the API loaded', async () => {
    expect(await runTaskThread(data('fail'))).toEqual({ type: 'thread-task-error', error: 'The task failed on purpose' })
    expect(await runTaskThread(data('missing'))).toEqual({ type: 'thread-task-error', error: 'The task-probe plugin has no thread task named missing' })
    // Only the plugins the API loaded at start, the trusted ones, are there to load.
    expect(await runTaskThread(data('double', { plugin: 'other' }))).toEqual({ type: 'thread-task-error', error: 'The other plugin is not among the plugins this API loaded' })
    // An entry that is another plugin's.
    expect(await runTaskThread(data('double', { plugins: [{ name: 'task-probe', dir: fixture, entry: `${fixture}/../process-probe/plugin.ts` }] })))
      .toMatchObject({ type: 'thread-task-error', error: expect.stringContaining('is not the task-probe plugin') })
  })
})
