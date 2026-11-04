import type { ComputedRef, MaybeRefOrGetter, Ref } from 'vue'

export interface SettingsFormOptions<T> {
  /** The value as it counts for changes, where an empty part is no change (default: the value itself, as JSON). */
  comparable?: (value: T) => unknown
  /** Something else unsaved beside the draft, such as a secret typed in. */
  alsoUnsaved?: () => boolean
}

export interface SettingsForm<T> {
  /** The draft the form edits: a copy of what was saved, copied again whenever that is loaded again. */
  state: Ref<T>
  /** Whether the draft differs from what was saved (or `alsoUnsaved` says so). */
  dirty: ComputedRef<boolean>
  /** Puts what was saved back in the draft. */
  reset: () => void
}

/**
 * A form over settings that were loaded (review API 15): a draft copy to edit, whether it changed, and the question
 * before leaving with unsaved changes (`useUnsavedGuard`). Saving stays the screen's: it sends the draft, then loads
 * what was saved again, which resets the draft. Settings are plain JSON, so the draft is a JSON copy.
 */
export function useSettingsForm<T extends object>(saved: MaybeRefOrGetter<T>, options: SettingsFormOptions<T> = {}): SettingsForm<T> {
  const copy = (value: T): T => JSON.parse(JSON.stringify(value)) as T
  const comparable = (value: T) => JSON.stringify(options.comparable ? options.comparable(value) : value)

  const state = ref(copy(toValue(saved))) as Ref<T>
  watch(() => toValue(saved), (value) => {
    state.value = copy(value)
  })
  const dirty = computed(() => comparable(state.value) !== comparable(toValue(saved)) || !!options.alsoUnsaved?.())
  useUnsavedGuard(dirty)

  return { state, dirty, reset: () => void (state.value = copy(toValue(saved))) }
}
