import type { ActionClass } from './actions.ts'
import type { ApiTokenKind, GrantableRole } from './actor.ts'

/**
 * A first-party module's manifest (decision 0019 points 2 and 3): its name, the parts it is made of, and whether it is
 * always on. A part is a folder with its own `feature.ts` (`kernel/feature.ts`): `features/<name>`, `modules/business/<name>` (RS10a)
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
  /**
   * Has its switch: an admin can switch the module off under Settings, Modules, and SHADE pauses it after repeated
   * failures (decision 0003, points 5 and 6). Only a module that is not always on, and only once its routes, schedules,
   * queues and listeners are gated by the switch (`kernel/module-switch.ts`); the other switched modules get theirs as
   * they are ported. Scaffolding: it goes once every `always: false` module has its gates, and `always: false` then
   * means switchable.
   */
  switch?: true
  /**
   * The console commands the module registers, by name (RS9a): each is `apps/api/src/console/<command>.ts`, and the
   * architecture test holds every named command to that file, one module per command. A module's command runs its
   * services through the module's front door.
   */
  commands?: readonly string[]
}

export const defineModule = (module: ModuleManifest): ModuleManifest => module

/**
 * What a module declares of the permission model (decision 0010, decision 0019 point 1.3), in the shape a module's
 * manifest part `permissions` uses, plus what only a module may declare. The kernel keeps the mechanism (`decide`,
 * the ceilings, the registry) and knows no module's action; each module declares its own in a browser-safe
 * `shared/permissions.ts` of one of its parts, gathered in `shade/exports/permissions.ts` and registered at start
 * (`registerModulePermissions`, `kernel/permissions.ts`).
 */
export interface ModulePermissions<A extends string = string, S extends string = string> {
  /** The module's name, as in `shade/exports/modules.ts`. */
  module: string
  /**
   * The first words its actions and steps start with: its own, and no other declarer's (`tokens` is the team's,
   * `rebuild` and `build` the delivery's). A module may not take one as its name (`reservedNames`).
   */
  namespaces: readonly string[]
  /** Its actions with their classes (decision 0010 point 4), as a module's `permissions.actions`; `[]` for none. */
  actions: Readonly<Record<A, readonly ActionClass[]>>
  /** Default grants for editors and AI team members, as a module's `permissions.grants`; admins hold every action. */
  grants?: Readonly<Partial<Record<GrantableRole, readonly NoInfer<A>[]>>>
  /**
   * What core's own work holds of them (decision 0010 point 16): the `system` actor's actions, each with the work
   * that needs it in the declaration's comment. A new background job adds what it needs here, in the same pull request.
   */
  system?: readonly NoInfer<A>[]
  /**
   * Steps (decision 0010 point 4): parts of what someone does that only a ceiling limits. Every principal holds them
   * but core's own work; no role, token or `uses` grants them, so they are not registered actions (`listActions`, the
   * Roles screen) and nobody chooses them. A step is checked beside the action of what it is part of.
   */
  steps?: Readonly<Record<S, readonly ActionClass[]>>
  /**
   * Its shared gates: actions any module may check, not only those that need this one (`settings.read` before reading
   * any module's configuration). Every other action of a module is checked by the module itself or one whose parts
   * need it; the architecture test holds the code to it (`scripts/architecture/permissions.ts`).
   */
  shared?: readonly NoInfer<A>[]
  /** Actions only a token of one kind holds, and no other principal (decision 0010 point 5): a build token's report. */
  tokenOnly?: Readonly<Partial<Record<NoInfer<A>, ApiTokenKind>>>
  /**
   * The names of the actions it registers as they come (`registerModuleActions`, `kernel/permissions.ts`), each in one
   * of its namespaces: content's collections. A module's `uses` may name one before it is registered.
   */
  registers?: RegExp
}

/** A module's permissions (`ModulePermissions`), typed by its own action and step names. */
export const defineModulePermissions = <const A extends string, const S extends string = never>(
  module: string,
  declaration: Omit<ModulePermissions<A, S>, 'module'>
): ModulePermissions<A, S> => ({ module, ...declaration })
