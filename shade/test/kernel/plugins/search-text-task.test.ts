import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { asPlugin, type ServiceContext } from '../../../kernel/context.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { loadPlugins, validatePlugin } from '../../../exports/plugins-all.ts'
import { runThreadTask } from '../../../kernel/plugins/thread-tasks.ts'
import { searchTextTask } from '../../../features/search/server/search-text.ts'

/*
 * A plugin's `searchText` (decision 0008 point 12.3): the words of a json field in a language, run as a thread task with a
 * budget. Core's own part checks the manifest; the task runs in this thread without the API's port.
 */

const pluginsDir = fileURLToPath(new URL('../../testing/fixtures/plugins', import.meta.url))
const unusedDb = {} as never
const base = { db: unusedDb, actor: null, via: 'cli' } as unknown as ServiceContext
const check = { check: (value: unknown) => ({ value, issues: [] }), empty: () => ({}) }
const rows = (value: unknown, { language }: { language: string }) => {
  const { rows } = value as { rows: Record<string, string>[] }
  if (!rows) throw new Error('No rows')
  return rows.map(row => row[language] ?? '').join(' ')
}
const plugin = (extra: Partial<ShadePlugin>): ShadePlugin => ({ name: 'search-check', version: '1.0.0', description: 'Test plugin', fieldChecks: { layout: check }, searchText: { layout: rows }, ...extra })

describe('searchText in the manifest', () => {
  it('names one of the plugin\'s own field checks, with a function', () => {
    expect(() => validatePlugin(plugin({}))).not.toThrow()
    expect(() => validatePlugin(plugin({ searchText: { other: rows } }))).toThrow(/searchText "other" is not one of the plugin's fieldChecks/)
    expect(() => validatePlugin(plugin({ searchText: { layout: 'no' as never } }))).toThrow(/searchText "layout" must be a function/)
    expect(() => validatePlugin(plugin({ searchText: [rows] as never }))).toThrow(/searchText must be/)
  })
})

describe('the searchText thread task', () => {
  beforeAll(async () => {
    await loadPlugins([plugin({})], { db: unusedDb, migrate: false, pluginsDir })
  })
  afterAll(async () => {
    await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
  })

  const own = () => asPlugin(base, 'search-check')
  const value = { rows: [{ nl: 'Een', en: 'One' }, { nl: 'Twee', en: 'Two' }] }

  it('runs the plugin\'s function with the value and the language, and gives the words', async () => {
    expect(await runThreadTask(own(), searchTextTask('layout'), { value, language: 'nl' }, { timeoutMs: 1_000 })).toEqual({ status: 'done', result: 'Een Twee' })
    expect(await runThreadTask(own(), searchTextTask('layout'), { value, language: 'en' }, { timeoutMs: 1_000 })).toEqual({ status: 'done', result: 'One Two' })
  })

  it('fails the run, not the caller, when the function throws; and refuses a name the plugin does not have', async () => {
    expect(await runThreadTask(own(), searchTextTask('layout'), { value: {}, language: 'nl' }, { timeoutMs: 1_000 })).toEqual({ status: 'failed', error: 'No rows' })
    await expect(runThreadTask(own(), searchTextTask('other'), { value, language: 'nl' }, { timeoutMs: 1_000 })).rejects.toThrow(/no thread task named searchText:other/)
  })
})
