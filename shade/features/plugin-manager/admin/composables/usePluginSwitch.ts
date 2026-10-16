import { setOwnSite, setPluginSwitch } from '../../../../platform/plugins/switch'

/**
 * Which plugins are on, in the admin (decision 0011): sets the shared plugin switch, so `useCan` refuses the
 * actions of plugins that are off and their sidebar entries, collections and blocks disappear. Loaded by the
 * default layout; `reload()` after switching a plugin. The server enforces the same switch on every request.
 */
export function usePluginSwitch() {
  const enabled = useState<string[] | null>('plugin-switch', () => null)
  const ownSite = useState<boolean>('own-site', () => true)

  async function load(force = false): Promise<void> {
    if (enabled.value && !force) return
    // The server knows every installed plugin, of every kind: one switch, the same as the server's.
    const switches = await $fetch<{ known: string[], plugins: string[], ownSite: boolean }>('/api/plugins/catalog/switches')
    setPluginSwitch(switches.known, switches.plugins)
    // Without an own website its features are off like a plugin (decision 0042).
    setOwnSite(switches.ownSite)
    ownSite.value = switches.ownSite
    enabled.value = switches.plugins
  }

  return { enabled, ownSite, load, reload: () => load(true) }
}
