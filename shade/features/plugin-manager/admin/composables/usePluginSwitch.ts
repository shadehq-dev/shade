import { setFeatureSwitch } from '../../../../kernel/features.ts'
import { setCatalogSwitch } from '../../../../kernel/plugins/switch.ts'

/**
 * Which plugins are on, in the admin (decision 0007): sets the shared plugin switch, so `useCan` refuses the
 * actions of plugins that are off and their sidebar entries and collections disappear. Loaded by the
 * default layout; `reload()` after switching a plugin. The server enforces the same switch on every request.
 * It also carries the optional core features an admin switched off (decision 0004 point 20.5), so their sidebar entries and
 * screens are hidden.
 */
export function usePluginSwitch() {
  const enabled = useState<string[] | null>(STATE_KEYS.pluginSwitch, () => null)
  const offFeatures = useState<string[]>(STATE_KEYS.offFeatures, () => [])

  async function load(force = false): Promise<void> {
    if (enabled.value && !force) return
    // The server knows every installed plugin, of every kind: one switch, the same as the server's.
    const switches = await $fetch<{ known: string[], plugins: string[], offFeatures: string[] }>('/api/plugins/catalog/switches')
    setCatalogSwitch(switches.known, switches.plugins)
    setFeatureSwitch(switches.offFeatures)
    offFeatures.value = switches.offFeatures
    enabled.value = switches.plugins
  }

  return { enabled, offFeatures, load, reload: () => load(true) }
}
