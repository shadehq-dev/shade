import type { CapabilityName } from './capabilities/index.ts'
import type { ShadeModule } from './define.ts'
import { createRegistry, type Registry } from '../registry.ts'

/*
 * The feature parts of the module manifest: the parts a feature owns (decision 0003), such as retention kinds, MCP
 * tools, data sources and collections; the core parts are the kernel's own (`CORE_PARTS`, define.ts). The
 * feature declares its key on `ShadeModule` (module augmentation in its `manifest.ts`) and registers a manifest part
 * here that checks and registers it. The loader runs the manifest parts and never names a feature;
 * `exports/manifest-parts.ts` loads every one before modules are loaded.
 *
 * Every feature part works the same way (cleanup step 6): its checks run before anything is registered, so a load
 * registers all or nothing; what it registers carries the module's name (`names.ts`); a registry refuses a name that
 * is taken; and `reset` forgets what the part registered, so the catalog can load again.
 */

interface ManifestPart {
  /** The manifest key it owns (`retention`, `mcp`, …). */
  key: string
  /** Adds what is wrong with the module's part to `problems` (every problem is listed at once). Registers nothing. */
  validate?: (plugin: ShadeModule, problems: string[]) => void
  /**
   * Adds what is wrong with the module's files to `problems` (its site part's head, decision 0017 point 6): asked by
   * `shade-module build` and by `loadModules` for every module with a folder (`folderProblems`). Registers nothing.
   */
  validateFolder?: (plugin: ShadeModule, dir: string, problems: string[]) => void
  /** Checks across the whole catalog (collections that refer to each other), after every module's own checks. */
  validateAll?: (plugins: readonly ShadeModule[], problems: string[]) => void
  /** Clashes with what is registered already (a data source taken), checked by `loadModules` before registering. */
  conflicts?: (plugin: ShadeModule) => string[]
  /** Forgets what earlier loads registered through this feature part, before the catalog registers again. */
  reset?: () => void
  /** Registers the part of a module of the catalog; runs once every module of the catalog checked out. */
  register?: (plugin: ShadeModule) => void
  /** Runs once every module registered (the content model is registered as a whole). */
  finish?: (plugins: readonly ShadeModule[]) => void
  /**
   * The lines its part needs of each capability (decision 0011), which the install consent lists: personal data, account
   * roles and tables referring to accounts, read models, rebuilds, payments, admin places. Read when a
   * package is built and again when it is loaded (`derivedCapabilities`), so the declaration grows with the feature
   * parts. A capability named with no lines is needed all the same. The definitions of the capabilities a feature gives
   * are registered from the same `manifest.ts` (`registerCapability`).
   */
  capabilityLines?: (plugin: ShadeModule) => Partial<Record<CapabilityName, string[]>>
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
 * Registers a feature part that keeps one value per module (review foundation 6): its consent categories, its answer
 * to "who uses this media item". `of` gives a module's value, or undefined for none; the values are forgotten when the
 * catalog loads again. Gives the values back by module, in the catalog's order.
 */
export function registerModuleValues<T>(part: Omit<ManifestPart, 'reset' | 'register'> & { of: (plugin: ShadeModule) => T | undefined }): Registry<T> {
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
