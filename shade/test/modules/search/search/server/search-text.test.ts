import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { log } from '../../../../../kernel/log.ts'
import type { ShadeModule } from '../../../../../kernel/modules/define.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { loadModules } from '../../../../../exports/installed-all.ts'
import type { JsonField } from '../../../../../modules/content/fields/index.ts'
import { hasSearchText, jsonTextIn } from '../../../../../modules/search/search/server/search-text.ts'

/*
 * The text of a json field for the search index (decision 0008 point 12.3), read through its module's `searchText`:
 * only from a module that is on, and a failure leaves the field out instead of failing the index.
 */

const modulesDir = fileURLToPath(new URL('../../../../testing/fixtures/modules', import.meta.url))
const unusedDb = {} as never
const ctx = { db: unusedDb, actor: null, via: 'cli' } as unknown as ServiceContext
const check = { check: (value: unknown) => ({ value, issues: [] }), empty: () => ({}) }
const plugin: ShadeModule = {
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
    await loadModules([plugin], { db: unusedDb, migrate: false, modulesDir })
  })
  afterAll(async () => {
    await loadModules([], { db: unusedDb, migrate: false, modulesDir })
  })
  afterEach(() => {
    setInstalledModuleSwitch([], [])
    vi.restoreAllMocks()
  })

  it('is the module\'s text in the language asked for', async () => {
    expect(hasSearchText('text-probe:layout')).toBe(true)
    expect(await jsonTextIn(ctx, 'nl')(field('layout'), value)).toBe('Een Twee')
    expect(await jsonTextIn(ctx, 'en')(field('layout'), value)).toBe('One Two')
  })

  it('is none for a check without a searchText, or another module\'s', async () => {
    expect(hasSearchText('text-probe:plain')).toBe(false)
    expect(hasSearchText('other:layout')).toBe(false)
    expect(await jsonTextIn(ctx, 'nl')(field('plain'), value)).toBeNull()
    expect(await jsonTextIn(ctx, 'nl')({ ...field('layout'), check: 'other:layout' }, value)).toBeNull()
  })

  it('is none while the module is off', async () => {
    setInstalledModuleSwitch(['text-probe'], [])
    expect(hasSearchText('text-probe:layout')).toBe(false)
    expect(await jsonTextIn(ctx, 'nl')(field('layout'), value)).toBeNull()
  })

  it('leaves the field out, logged without the value, when the module\'s function fails or gives no text', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    expect(await jsonTextIn(ctx, 'nl')(field('layout'), { rows: null })).toBeNull()
    expect(warn).toHaveBeenCalledWith('A module\'s search text failed: the field is left out of the index', { plugin: 'text-probe', check: 'text-probe:layout', outcome: 'failed' })
    expect(await jsonTextIn(ctx, 'nl')(field('odd'), value)).toBeNull()
  })
})
