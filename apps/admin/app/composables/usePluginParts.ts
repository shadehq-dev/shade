import type { Action, AdminPartKind } from '@shadestack/core/schema'

/**
 * The plugins' places in the admin (decision 0009): their dashboard widgets, entry panels, contact panels and settings
 * sections, from server packages and development plugins (usePluginContributions). Only what the signed-in editor may
 * see, of plugins that are on:
 * - widgets, panels and contact panels: the editor may perform their `requires`;
 * - settings sections: plugin configuration, for admins only (`plugins.manage`), whatever the plugin's own actions.
 * Hiding is a convenience: what a part reads or changes goes through the API, with the editor's own rights.
 */
export function usePluginParts() {
  const { parts: all } = usePluginContributions()
  const enabled = useState<string[] | null>(STATE_KEYS.pluginSwitch, () => null)
  const can = useCan()

  /** What this editor sees: the plugin is on, and they may perform the part's action. */
  const shown = (kind: AdminPartKind) => computed(() => all.value.filter(part =>
    part.kind === kind && (enabled.value?.includes(part.plugin) ?? false) && can(part.requires as Action) && (kind !== 'settings' || can('plugins.manage'))))

  const widgets = shown('widget')
  const panels = shown('panel')
  const contactPanels = shown('contact-panel')
  const settings = shown('settings')
  return {
    widgets,
    settings,
    /** The panels on a contact of the People screen (decision 0053 point 6.5). */
    contactPanels,
    /** The panels of one collection's entry editor. */
    panelsFor: (collection: () => string | undefined) => computed(() => panels.value.filter(panel => panel.collections.includes(collection() ?? '')))
  }
}
