import type { ComputedRef, MaybeRefOrGetter, Ref } from 'vue'

export interface SettingsFormOptions<T> {
  /** The value as it counts for changes, where an empty part is no change (default: the value itself, as JSON). */
  comparable?: (value: T) => unknown
  /** Something else unsaved beside the draft, such as a secret typed in. */
  alsoUnsaved?: () => boolean
}

export interface SettingsForm<T> {
  /** The draft the form edits: a copy of what was saved, copied again whenever that is loaded again, except for the parts typed in since the last copy. */
  state: Ref<T>
  /** Whether the draft differs from what was saved (or `alsoUnsaved` says so). */
  dirty: ComputedRef<boolean>
  /** Puts what was saved back in the draft. */
  reset: () => void
}

/**
 * A form over settings that were loaded (review API 15): a draft copy to edit, whether it changed, and the question
 * before leaving with unsaved changes (`useUnsavedGuard`). Saving stays the screen's: it sends the draft, then loads
 * what was saved again, which resets the draft except for what was typed in since. Settings are plain JSON, so the draft is a JSON copy.
 */
export function useSettingsForm<T extends object>(saved: MaybeRefOrGetter<T>, options: SettingsFormOptions<T> = {}): SettingsForm<T> {
  const copy = (value: T): T => JSON.parse(JSON.stringify(value)) as T
  const comparable = (value: T) => JSON.stringify(options.comparable ? options.comparable(value) : value)

  const state = ref(copy(toValue(saved))) as Ref<T>
  // What was saved when the draft was last taken: a part of the draft that differs from it was typed since.
  let loaded = copy(toValue(saved)) as Record<string, unknown>
  watch(() => toValue(saved), (value) => {
    const draft = state.value as Record<string, unknown>
    const next = copy(value) as Record<string, unknown>
    const merged = copy(value) as Record<string, unknown>
    // Loading again (after a save) takes over what the draft still has as it was loaded, and keeps what was typed since.
    for (const key of Object.keys(draft)) {
      if (JSON.stringify(draft[key]) !== JSON.stringify(loaded[key])) merged[key] = draft[key]
    }
    loaded = next
    state.value = merged as T
  })
  const dirty = computed(() => comparable(state.value) !== comparable(toValue(saved)) || !!options.alsoUnsaved?.())
  useUnsavedGuard(dirty)

  function reset() {
    loaded = copy(toValue(saved)) as Record<string, unknown>
    state.value = copy(toValue(saved))
  }

  return { state, dirty, reset }
}
