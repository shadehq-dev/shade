import { setCatalogSwitch } from '../../../../../kernel/modules/switch.ts'

/**
 * Which modules are on, in the admin (decision 0011): sets the shared module switch, so `useCan` refuses the
 * actions of modules that are off and their sidebar entries and collections disappear. Loaded by the
 * default layout; `reload()` after switching a module. The server enforces the same switch on every request.
 * It also loads the switchable modules an admin switched off (decision 0003 point 20.5) into Settings' feature
 * switch (`useModuleSwitch`), so their sidebar entries and screens are hidden.
 */
export function useInstalledModuleSwitch() {
  const enabled = useState<string[] | null>(STATE_KEYS.installedModuleSwitch, () => null)
  const features = useModuleSwitch()

  async function load(force = false): Promise<void> {
    if (enabled.value && !force) return
    // The server knows every installed module, of every kind: one switch, the same as the server's.
    const switches = await $fetch<{ known: string[], plugins: string[], offModules: string[] }>('/api/packages/catalog/switches')
    setCatalogSwitch(switches.known, switches.plugins)
    features.set(switches.offModules)
    enabled.value = switches.plugins
  }

  return { enabled, offModules: features.offModules, load, reload: () => load(true) }
}
