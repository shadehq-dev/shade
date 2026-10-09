import { setPluginSwitch } from '../../../../platform/plugins/switch'

/**
 * Which plugins are on, in the admin (decision 0011): sets the shared plugin switch, so `useCan` refuses the
 * actions of plugins that are off and their sidebar entries, collections and blocks disappear. Loaded by the
 * default layout; `reload()` after switching a plugin. The server enforces the same switch on every request.
 */
export function usePluginSwitch() {
  const enabled = useState<string[] | null>('plugin-switch', () => null)
  const names = (useRuntimeConfig().public.pluginNames as string[] | undefined) ?? []

  async function load(force = false): Promise<void> {
    if (enabled.value && !force) return
    const list = await $fetch<string[]>('/api/plugin-catalog/enabled')
    setPluginSwitch(names, list)
    enabled.value = list
  }

  return { enabled, load, reload: () => load(true) }
}
