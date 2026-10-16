import type { ShadePlugin } from './define'

/*
 * Parts of the plugin manifest that a feature owns (decision 0048): retention kinds, MCP tools, data sources, blocks,
 * collections, … The feature declares its key on `ShadePlugin` (module augmentation in its `plugin-slot.ts`) and
 * registers a slot here that checks and registers that part. The loader runs the slots and never names a feature;
 * `exports/plugins.ts` loads every slot before plugins are loaded.
 */

export interface PluginSlot {
  /** The manifest key it owns (`retention`, `mcp`, …). */
  key: string
  /** Adds what is wrong with the plugin's part to `problems` (every problem is listed at once). Registers nothing. */
  validate?: (plugin: ShadePlugin, problems: string[]) => void
  /** Clashes with what is registered already (a block type taken), checked by `loadPlugins` before registering. */
  conflicts?: (plugin: ShadePlugin) => string[]
  /** Forgets what earlier loads registered, when its registry is rebuilt from the catalog each time. */
  reset?: () => void
  /** Registers the part of a plugin of the catalog; runs once every plugin of the catalog checked out. */
  register?: (plugin: ShadePlugin) => void
  /**
   * Uploaded plugins (decision 0034) may have this part: called with all of them whenever they change. Without it,
   * an uploaded plugin with this part is refused.
   */
  uploaded?: (plugins: readonly ShadePlugin[]) => void
}

const slots = new Map<string, PluginSlot>()

/** Adds a feature's slot. Registering a key again replaces it (a module evaluated again in development). */
export function registerPluginSlot(slot: PluginSlot): void {
  slots.set(slot.key, slot)
}

/** Every registered slot, in the order the features registered them. */
export function pluginSlots(): readonly PluginSlot[] {
  return [...slots.values()]
}
