/**
 * A first-party module's manifest (decision 0019 points 2 and 3): its name, the parts it is made of, and whether it is
 * always on. A part is a folder with its own `feature.ts` (`kernel/feature.ts`): `features/<name>`, `business/<name>`
 * or `fields`, named by its folder; a module may span several until modules get folders of their own. Every module is
 * listed in `shade/exports/modules.ts`. Pure data: the architecture test reads that file statically
 * (`scripts/architecture/features.ts`), it never imports it.
 */
export interface ModuleManifest {
  /** The module's name (`content`, `delivery`), the word SHADE's text uses for it. */
  name: string
  /** The parts that make it up, by folder name. Each part is in exactly one module. */
  parts: readonly string[]
  /**
   * On in every instance and every flavour (decision 0019 point 3). A module that is not can be switched off per
   * instance; an always-on module needs one only where the architecture test's `ALWAYS_NEEDS_SWITCHED` allows it.
   */
  always: boolean
}

export const defineModule = (module: ModuleManifest): ModuleManifest => module
