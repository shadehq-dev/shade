import type { PluginAbilities } from './abilities'
import type { ShadePlugin } from './define'

/*
 * Parts of the plugin manifest that a feature owns (decision 0004): retention kinds, MCP tools, data sources, blocks,
 * collections, … The feature declares its key on `ShadePlugin` (module augmentation in its `plugin-slot.ts`) and
 * registers a slot here that checks and registers that part. The loader runs the slots and never names a feature;
 * `exports/plugin-slots.ts` loads every slot before plugins are loaded.
 *
 * Every slot works the same way (cleanup step 6): its checks run before anything is registered, so a load registers
 * all or nothing; what it registers carries the plugin's name (`names.ts`); a registry refuses a name that is taken;
 * and `reset` forgets what the slot registered, so the catalog can load again.
 */

export interface PluginSlot {
  /** The manifest key it owns (`retention`, `mcp`, …). */
  key: string
  /** Adds what is wrong with the plugin's part to `problems` (every problem is listed at once). Registers nothing. */
  validate?: (plugin: ShadePlugin, problems: string[]) => void
  /** Checks across the whole catalog (collections that refer to each other), after every plugin's own checks. */
  validateAll?: (plugins: readonly ShadePlugin[], problems: string[]) => void
  /** Clashes with what is registered already (a block type taken), checked by `loadPlugins` before registering. */
  conflicts?: (plugin: ShadePlugin) => string[]
  /** Forgets what earlier loads registered through this slot, before the catalog registers again. */
  reset?: () => void
  /** Registers the part of a plugin of the catalog; runs once every plugin of the catalog checked out. */
  register?: (plugin: ShadePlugin) => void
  /** Runs once every plugin registered (the content model is registered as a whole). */
  finish?: (plugins: readonly ShadePlugin[]) => void
  /**
   * Uploaded plugins (decision 0007) may have this part: called with all of them whenever they change. Without it,
   * an uploaded plugin with this part is refused.
   */
  uploaded?: (plugins: readonly ShadePlugin[]) => void
  /**
   * What the plugin's part lets it do that the install consent screen lists (`abilities.ts`, decision 0008): personal
   * data it keeps, tables referring to visitors. Read when a package is built and again when it is loaded.
   */
  abilities?: (plugin: ShadePlugin) => PluginAbilities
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
