// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's `HookPayloads`):
// each an alias of one of its events until 0.1.0 (decision 0051 point 5). Loaded by its service and by
// `exports/manifest-parts.ts`.
import { registerHookAlias } from '../../events/server/index.ts'

declare module '../../../kernel/hooks' {
  interface HookPayloads {
    /**
     * A plugin was switched on or off (decisions 0007, 0013): a durable subscription to `plugins.plugin.switched`, as
     * the plugin (decision 0051); the plugin itself hears only its switching on. Switching off: `redirectItemsTo` is
     * where the admin chose to send its item pages while it is off (or null), `itemPaths` their paths, every language
     * counted, in parts of `ITEM_PATHS_PER_EVENT`; the website plugin's redirects follow them, and remove them when it is switched on again.
     */
    onPluginSwitch: { plugin: string, enabled: boolean, redirectItemsTo: string | null, itemPaths: string[] }
    /**
     * A plugin's settings were saved on the Plugins page: a durable subscription to `plugins.plugin.settings-changed`,
     * as the plugin (decision 0051), with the names of the settings that changed (a secret's name too, never a
     * value); a plugin follows its own (the appointments plugin moves its planned reminders when their hours change).
     */
    onPluginSettings: { plugin: string, changed: string[] }
  }
}

type Switched = { plugin: string, enabled: boolean, redirectItemsTo: string | null, itemPaths: string[] }

registerHookAlias('onPluginSwitch', 'plugins.plugin.switched', (event, plugin) => {
  const switched = event.data as Switched
  // Its own switch-off waited while it was off: it never heard that, and doesn't now.
  return switched.plugin === plugin && !switched.enabled ? null : switched
})
registerHookAlias('onPluginSettings', 'plugins.plugin.settings-changed', event => event.data as { plugin: string, changed: string[] })
