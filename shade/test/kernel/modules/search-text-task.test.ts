import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { asModule, type ServiceContext } from '../../../kernel/context.ts'
import type { ShadeModule } from '../../../kernel/modules/define.ts'
import { loadModules, validateModule } from '../../../exports/installed-all.ts'
import { runThreadTask } from '../../../kernel/modules/thread-tasks.ts'
import { searchTextTask } from '../../../modules/search/search/server/search-text.ts'

/*
 * A module's `searchText` (decision 0008 point 12.3): the words of a json field in a language, run as a thread task with a
 * budget. Core's own part checks the manifest; the task runs in this thread without the API's port.
 */

const modulesDir = fileURLToPath(new URL('../../testing/fixtures/modules', import.meta.url))
const unusedDb = {} as never
const base = { db: unusedDb, actor: null, via: 'cli' } as unknown as ServiceContext
const check = { check: (value: unknown) => ({ value, issues: [] }), empty: () => ({}) }
const rows = (value: unknown, { language }: { language: string }) => {
  const { rows } = value as { rows: Record<string, string>[] }
  if (!rows) throw new Error('No rows')
  return rows.map(row => row[language] ?? '').join(' ')
}
const plugin = (extra: Partial<ShadeModule>): ShadeModule => ({ name: 'search-check', version: '1.0.0', description: 'Test plugin', fieldChecks: { layout: check }, searchText: { layout: rows }, ...extra })

describe('searchText in the manifest', () => {
  it('names one of the plugin\'s own field checks, with a function', () => {
    expect(() => validateModule(plugin({}))).not.toThrow()
    expect(() => validateModule(plugin({ searchText: { other: rows } }))).toThrow(/searchText "other" is not one of the plugin's fieldChecks/)
    expect(() => validateModule(plugin({ searchText: { layout: 'no' as never } }))).toThrow(/searchText "layout" must be a function/)
    expect(() => validateModule(plugin({ searchText: [rows] as never }))).toThrow(/searchText must be/)
  })
})

describe('the searchText thread task', () => {
  beforeAll(async () => {
    await loadModules([plugin({})], { db: unusedDb, migrate: false, modulesDir })
  })
  afterAll(async () => {
    await loadModules([], { db: unusedDb, migrate: false, modulesDir })
  })

  const own = () => asModule(base, 'search-check')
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
