import { setFeatureSwitch } from '../../../../kernel/features.ts'

/**
 * Which optional core features are off, in the admin (decision 0004 point 20.5): their sidebar entries and screens are
 * hidden, and `useCan` refuses what they do. `set` takes the features that are off, from the plugin switch's load
 * (`usePluginSwitch`) or from Settings' feature switches after a switch; the server enforces the same on every request.
 */
export function useFeatureSwitch() {
  const offFeatures = useState<string[]>(STATE_KEYS.offFeatures, () => [])

  function set(off: readonly string[]): void {
    setFeatureSwitch(off)
    offFeatures.value = [...off]
  }

  return { offFeatures, set }
}
