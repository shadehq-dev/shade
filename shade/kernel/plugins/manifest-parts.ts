import type { CapabilityName } from './capabilities/index.ts'
import type { ShadePlugin } from './define.ts'
import { createRegistry, type Registry } from '../registry.ts'

/*
 * The feature parts of the plugin manifest: the parts a feature owns (decision 0004), such as retention kinds, MCP
 * tools, data sources and collections; the core parts are the kernel's own (`CORE_PARTS`, define.ts). The
 * feature declares its key on `ShadePlugin` (module augmentation in its `manifest.ts`) and registers a manifest part
 * here that checks and registers it. The loader runs the manifest parts and never names a feature;
 * `exports/manifest-parts.ts` loads every one before plugins are loaded.
 *
 * Every feature part works the same way (cleanup step 6): its checks run before anything is registered, so a load
 * registers all or nothing; what it registers carries the plugin's name (`names.ts`); a registry refuses a name that
 * is taken; and `reset` forgets what the part registered, so the catalog can load again.
 */

export interface ManifestPart {
  /** The manifest key it owns (`retention`, `mcp`, …). */
  key: string
  /** Adds what is wrong with the plugin's part to `problems` (every problem is listed at once). Registers nothing. */
  validate?: (plugin: ShadePlugin, problems: string[]) => void
  /**
   * Adds what is wrong with the plugin's files to `problems` (its site part's head, decision 0018 point 6): asked by
   * `shade-plugin build` and by `loadPlugins` for every plugin with a folder (`folderProblems`). Registers nothing.
   */
  validateFolder?: (plugin: ShadePlugin, dir: string, problems: string[]) => void
  /** Checks across the whole catalog (collections that refer to each other), after every plugin's own checks. */
  validateAll?: (plugins: readonly ShadePlugin[], problems: string[]) => void
  /** Clashes with what is registered already (a data source taken), checked by `loadPlugins` before registering. */
  conflicts?: (plugin: ShadePlugin) => string[]
  /** Forgets what earlier loads registered through this feature part, before the catalog registers again. */
  reset?: () => void
  /** Registers the part of a plugin of the catalog; runs once every plugin of the catalog checked out. */
  register?: (plugin: ShadePlugin) => void
  /** Runs once every plugin registered (the content model is registered as a whole). */
  finish?: (plugins: readonly ShadePlugin[]) => void
  /**
   * Untrusted plugins (decision 0007) may have this part: called with all of them whenever they change. Without it,
   * an untrusted plugin with this part is refused.
   */
  untrusted?: (plugins: readonly ShadePlugin[]) => void
  /**
   * The lines its part needs of each capability (decision 0008), which the install consent lists: personal data, user
   * roles and tables referring to users, read models, rebuilds, form submissions, payments, admin places. Read when a
   * package is built and again when it is loaded (`derivedCapabilities`), so the declaration grows with the feature
   * parts. A capability named with no lines is needed all the same. The definitions of the capabilities a feature gives
   * are registered from the same `manifest.ts` (`registerCapability`).
   */
  capabilityLines?: (plugin: ShadePlugin) => Partial<Record<CapabilityName, string[]>>
}

const parts = new Map<string, ManifestPart>()

/** Adds a feature's manifest part. Registering a key again replaces it (a module evaluated again in development). */
export function registerManifestPart(part: ManifestPart): void {
  parts.set(part.key, part)
}

/** Every registered feature part, in the order the features registered them. */
export function manifestParts(): readonly ManifestPart[] {
  return [...parts.values()]
}

/**
 * Registers a feature part that keeps one value per plugin (review foundation 6): its consent categories, its answer
 * to "who uses this media item". `of` gives a plugin's value, or undefined for none; the values are forgotten when the
 * catalog loads again. Gives the values back by plugin, in the catalog's order.
 */
export function registerPluginValues<T>(part: Omit<ManifestPart, 'reset' | 'register'> & { of: (plugin: ShadePlugin) => T | undefined }): Registry<T> {
  const values = createRegistry<T>(`${part.key} of a plugin`)
  const { of, ...rest } = part
  registerManifestPart({
    ...rest,
    reset: () => values.clear(),
    register: (plugin) => {
      const value = of(plugin)
      if (value !== undefined) values.register(plugin.name, value)
    }
  })
  return values
}
