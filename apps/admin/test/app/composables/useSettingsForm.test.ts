import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, toValue, watch } from 'vue'

beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('toValue', toValue)
  vi.stubGlobal('useUnsavedGuard', () => {})
})
afterEach(() => vi.unstubAllGlobals())

describe('useSettingsForm', () => {
  it('takes over what was loaded again, but keeps what was typed since the last load', async () => {
    const { useSettingsForm } = await import('../../../app/composables/useSettingsForm.ts')
    const saved = ref({ name: 'Old', city: 'Utrecht', note: 'a' })
    const { state, dirty } = useSettingsForm(saved)
    expect(dirty.value).toBe(false)
    // Typed in `name` and saved; then typed in `city` before the reload arrives.
    state.value.name = 'New'
    state.value.city = 'Delft'
    saved.value = { name: 'New', city: 'Utrecht', note: 'b' }
    await nextTick()
    expect(state.value).toEqual({ name: 'New', city: 'Delft', note: 'b' })
    expect(dirty.value).toBe(true)
    // Loaded again with no edits since: everything follows what was saved.
    saved.value = { name: 'New', city: 'Delft', note: 'c' }
    await nextTick()
    expect(state.value).toEqual({ name: 'New', city: 'Delft', note: 'c' })
    expect(dirty.value).toBe(false)
  })

  it('takes over what the server stored for what was sent, so a normalised save leaves nothing unsaved', async () => {
    const { useSettingsForm } = await import('../../../app/composables/useSettingsForm.ts')
    const saved = ref({ name: 'Old', city: 'Utrecht' })
    const { state, dirty, markSaved } = useSettingsForm(saved)
    state.value.name = ' New '
    const sent = { name: state.value.name }
    // Typed in `city` while the save runs.
    state.value.city = 'Delft'
    markSaved(sent)
    saved.value = { name: 'New', city: 'Utrecht' }
    await nextTick()
    expect(state.value).toEqual({ name: 'New', city: 'Delft' })
    // A later load compares with that load again, not with what was sent.
    state.value.city = 'Utrecht'
    state.value.name = ' New '
    saved.value = { name: 'New', city: 'Utrecht' }
    await nextTick()
    expect(state.value.name).toBe(' New ')
    state.value.name = 'New'
    expect(dirty.value).toBe(false)
  })

  it('puts what was saved back with reset, and compares later loads with it', async () => {
    const { useSettingsForm } = await import('../../../app/composables/useSettingsForm.ts')
    const saved = ref({ name: 'Old' })
    const { state, reset } = useSettingsForm(saved)
    state.value.name = 'Typed'
    reset()
    expect(state.value.name).toBe('Old')
    saved.value = { name: 'Newer' }
    await nextTick()
    expect(state.value.name).toBe('Newer')
  })
})
