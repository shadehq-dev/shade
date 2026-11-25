import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { log } from '../../../../kernel/log.ts'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { loadPlugins } from '../../../../exports/plugins-all.ts'
import type { JsonField } from '../../../../fields/index.ts'
import { hasSearchText, jsonTextIn } from '../../../../features/search/server/search-text.ts'

/*
 * The text of a json field for the search index (decision 0005 point 12.3), read through its plugin's `searchText`:
 * only from a plugin that is on, and a failure leaves the field out instead of failing the index.
 */

const pluginsDir = fileURLToPath(new URL('../../../testing/fixtures/plugins', import.meta.url))
const unusedDb = {} as never
const ctx = { db: unusedDb, actor: null, via: 'cli' } as unknown as ServiceContext
const check = { check: (value: unknown) => ({ value, issues: [] }), empty: () => ({}) }
const plugin: ShadePlugin = {
  name: 'text-probe',
  version: '1.0.0',
  description: 'Test plugin',
  fieldChecks: { layout: check, plain: check, odd: check },
  searchText: {
    layout: (value, { language }) => (value as { rows: Record<string, string>[] }).rows.map(row => row[language] ?? '').join(' '),
    odd: () => 42 as never
  }
}
const field = (name: string): JsonField => ({ kind: 'json', name: 'body', label: 'Body', check: `text-probe:${name}` })
const value = { rows: [{ nl: 'Een', en: 'One' }, { nl: 'Twee', en: 'Two' }] }

describe('a json field\'s search text', () => {
  beforeAll(async () => {
    await loadPlugins([plugin], { db: unusedDb, migrate: false, pluginsDir })
  })
  afterAll(async () => {
    await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
  })
  afterEach(() => {
    setPluginSwitch([], [])
    vi.restoreAllMocks()
  })

  it('is the plugin\'s text in the language asked for', async () => {
    expect(hasSearchText('text-probe:layout')).toBe(true)
    expect(await jsonTextIn(ctx, 'nl')(field('layout'), value)).toBe('Een Twee')
    expect(await jsonTextIn(ctx, 'en')(field('layout'), value)).toBe('One Two')
  })

  it('is none for a check without a searchText, or another plugin\'s', async () => {
    expect(hasSearchText('text-probe:plain')).toBe(false)
    expect(hasSearchText('other:layout')).toBe(false)
    expect(await jsonTextIn(ctx, 'nl')(field('plain'), value)).toBeNull()
    expect(await jsonTextIn(ctx, 'nl')({ ...field('layout'), check: 'other:layout' }, value)).toBeNull()
  })

  it('is none while the plugin is off', async () => {
    setPluginSwitch(['text-probe'], [])
    expect(hasSearchText('text-probe:layout')).toBe(false)
    expect(await jsonTextIn(ctx, 'nl')(field('layout'), value)).toBeNull()
  })

  it('leaves the field out, logged without the value, when the plugin\'s function fails or gives no text', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    expect(await jsonTextIn(ctx, 'nl')(field('layout'), { rows: null })).toBeNull()
    expect(warn).toHaveBeenCalledWith('A plugin\'s search text failed: the field is left out of the index', { plugin: 'text-probe', check: 'text-probe:layout', outcome: 'failed' })
    expect(await jsonTextIn(ctx, 'nl')(field('odd'), value)).toBeNull()
  })
})
