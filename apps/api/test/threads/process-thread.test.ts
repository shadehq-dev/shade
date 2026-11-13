import { fileURLToPath } from 'node:url'
import { and, eq } from 'drizzle-orm'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { isPluginOn, loadPlugins, setPluginSwitch } from '@shadestack/core/plugins'
import { memoryCoordination } from '@shadestack/core/services'
import * as tables from '@shadestack/core/tables'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { testConfig } from '../testing/runtime.ts'
import { runProcessThread, type ProcessThreadData, type ProcessThreadMessage } from '../../src/threads/process-thread.ts'

/*
 * A plugin's process in its worker thread (decision 0010 point 16; plugin platform design §4.4): the thread loads the
 * plugins the worker loaded, runs the process as the plugin's own actor with its own context, says 'ready' and beats
 * while it runs, ends when told to stop, and ends with its error when the process throws or returns on its own. Run
 * here in the test's thread (`runProcessThread`), with core's process-probe fixture.
 */

const fixture = fileURLToPath(new URL('../../../../shade/test/testing/fixtures/plugins/process-probe', import.meta.url))

describe.skipIf(!TEST_DATABASE_URL)('runProcessThread', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.pluginKvData)
    await test.db.delete(tables.plugins)
    await test.db.insert(tables.plugins).values({ name: 'process-probe', enabled: true, settings: {} })
  })

  const data = (process: string): ProcessThreadData => ({
    plugin: 'process-probe',
    process,
    leaseToken: 7,
    config: testConfig({ SHADE_API_ROLE: 'worker' }),
    plugins: [{ name: 'process-probe', dir: fixture, entry: `${fixture}/plugin.ts` }],
    packageRoots: [],
    connectionSlots: null
  })

  /** Starts the thread's work; returns what it posted, a way to stop it and its exit code. */
  function run(process: string, messages = memoryCoordination().messages) {
    const posted: ProcessThreadMessage[] = []
    const stop = new AbortController()
    const exited = runProcessThread(data(process), message => posted.push(message), stop.signal, { db: test.db, messages })
    return { posted, stop: () => stop.abort(), exited }
  }

  const until = async (check: () => boolean | Promise<boolean>) => {
    for (let tries = 0; tries < 200; tries++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error('It never happened')
  }

  it('runs a trusted plugin\'s process as the plugin\'s own actor until it is stopped, then ends with code 0', async () => {
    const counter = run('counter')
    // Its kv is the plugin's own: written through the context the thread made for it (pluginOfContext).
    await until(async () => (await test.db.select().from(tables.pluginKvData).where(and(eq(tables.pluginKvData.plugin, 'process-probe'), eq(tables.pluginKvData.key, 'starts')))).length === 1)
    expect(counter.posted).toEqual([{ type: 'ready' }])
    counter.stop()
    expect(await counter.exited).toBe(0)
    const rows = await test.db.select().from(tables.pluginKvData).where(eq(tables.pluginKvData.plugin, 'process-probe')).orderBy(tables.pluginKvData.key)
    expect(rows.map(({ key, value, counter }) => ({ key, value, counter }))).toEqual([
      // The plugin's own actor (what its `uses` lists, nothing more), with its singleton lease's token, and the connections only a process's context has (decision 0010 point 28).
      { key: 'started-as', value: { role: 'plugin', plugin: 'process-probe', leaseToken: 7, hasConnections: true }, counter: null },
      { key: 'starts', value: null, counter: 1 }
    ])
  })

  it('ends with code 1 and the error when the process throws, or when the plugin has no such process', async () => {
    const crash = run('crash')
    expect(await crash.exited).toBe(1)
    expect(crash.posted).toEqual([{ type: 'ready' }, { type: 'error', error: 'The probe crashed on purpose' }])
    const missing = run('nothing')
    expect(await missing.exited).toBe(1)
    expect(missing.posted).toEqual([{ type: 'error', error: 'The process-probe plugin has no process named nothing' }])
  })

  it('follows the plugin switch while it runs, so hooks fired here stop reaching a plugin switched off', async () => {
    const { messages } = memoryCoordination()
    const counter = run('counter', messages)
    try {
      await until(() => counter.posted.length > 0)
      expect(isPluginOn('process-probe')).toBe(true)
      // Switched off in another container: the row changes and the message comes.
      await test.db.update(tables.plugins).set({ enabled: false })
      await messages.publish('plugins', { kind: 'switched' })
      await until(() => !isPluginOn('process-probe'))
    } finally {
      counter.stop()
      await counter.exited
      setPluginSwitch([], [])
    }
  })
})
