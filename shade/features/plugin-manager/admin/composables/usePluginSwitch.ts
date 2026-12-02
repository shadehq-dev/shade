import { setCatalogSwitch } from '../../../../kernel/plugins/switch.ts'

/**
 * Which plugins are on, in the admin (decision 0011): sets the shared plugin switch, so `useCan` refuses the
 * actions of plugins that are off and their sidebar entries and collections disappear. Loaded by the
 * default layout; `reload()` after switching a plugin. The server enforces the same switch on every request.
 * It also loads the switchable modules an admin switched off (decision 0003 point 20.5) into Settings' feature
 * switch (`useModuleSwitch`), so their sidebar entries and screens are hidden.
 */
export function usePluginSwitch() {
  const enabled = useState<string[] | null>(STATE_KEYS.pluginSwitch, () => null)
  const features = useModuleSwitch()

  async function load(force = false): Promise<void> {
    if (enabled.value && !force) return
    // The server knows every installed plugin, of every kind: one switch, the same as the server's.
    const switches = await $fetch<{ known: string[], plugins: string[], offModules: string[] }>('/api/plugins/catalog/switches')
    setCatalogSwitch(switches.known, switches.plugins)
    features.set(switches.offModules)
    enabled.value = switches.plugins
  }

  return { enabled, offModules: features.offModules, load, reload: () => load(true) }
}
