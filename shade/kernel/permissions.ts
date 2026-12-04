// Pure configuration: browser-safe imports only, so the admin SPA can use it (`useCan`)
// without pulling database code into the browser bundle.
import type { Actor, ApiTokenKind, GrantableRole, Role } from './actor.ts'
import { ACTION_CLASSES, KERNEL_ACTIONS, type Action, type ActionClass, type ModuleActionName } from './actions.ts'
import { forbidden, permissionRefused, unauthorized } from './errors.ts'
import type { ModulePermissions } from './module.ts'
import { moduleState } from './module-switch.ts'
import { isInstalledModuleOn } from './modules/switch.ts'

/**
 * What each role holds before any declaration. Deny by default: an action no grant names is refused.
 *
 * - admin: every registered action, the kernel's, the modules', the collections' and the modules'.
 * - editor and ai: nothing here. The modules grant them their defaults in their declarations
 *   (`defineModulePermissions`, gathered in `shade/exports/permissions.ts`), collections and modules theirs.
 * - module: nothing. A module actor holds only what its manifest lists in `uses` (decision 0011, `setModuleGrants`).
 * - system: nothing by role. Core's own work holds what the modules declare as `system` (decision 0010 point 16).
 * - program: nothing. A program's actor holds only what its approved declaration lists in `uses` (decision 0006 point 2).
 */
export const ROLE_PERMISSIONS = { admin: 'all', package: [], system: [], program: [] } as const satisfies Readonly<Record<Exclude<Role, GrantableRole>, 'all' | readonly []>>

/**
 * Who may hold an action, as the ceilings see it (decision 0010 point 1): the admin role, any other team role (the
 * editor defaults, a custom role, a module's team role), the AI role, a token of a team member (which also counts as its
 * member's role), a module's own actor, a program, and core's own work. Accounts hold abilities, never actions (0009).
 */
export type Holder = 'admin' | 'member' | 'ai' | 'token' | 'package' | 'program' | 'system'

/**
 * The classes each holder may never hold (decision 0010 point 4), whatever its grants say: the one table that replaced
 * the admin-only, module-forbidden, MCP-forbidden and automation-forbidden lists. A token is checked as itself and as
 * its member's role. Core's own work has no ceiling: it holds exactly the modules' `system` grants.
 */
export const CEILINGS: Readonly<Record<Holder, readonly ActionClass[]>> = {
  admin: [],
  member: ['admin'],
  ai: ['admin', 'never-ai'],
  token: ['in-person', 'reauth'],
  package: ['admin', 'never-package', 'in-person', 'reauth'],
  program: ['admin', 'never-package', 'in-person', 'reauth'],
  system: []
}

/**
 * A class of one action lifted on one token surface (decision 0010 point 4): over that surface the class does not keep
 * the action from a holder whose ceiling has it; on every other route it holds. Only a module declares one, on an
 * action it registers as it comes (`registerModuleActions`): content on the delete of a collection that says
 * `aiDeletes`, `{ class: 'never-ai', surface: 'mcp' }`. A module never may (`registerActions` refuses it).
 */
export interface ActionLift {
  class: ActionClass
  surface: TokenSurface
}

/**
 * An action a module registers as it comes (`registerModuleActions`): its classes, a lift of one of them, and whether
 * core's own work holds it (decision 0010 point 16).
 */
export interface ModuleAction {
  classes: readonly ActionClass[]
  lift?: ActionLift
  system?: boolean
  /** The module whose manifest declares what the action is about (a module's collection), which then owns it (`ownerOf`). */
  plugin?: string
}

/**
 * Who owns an action or a step (decision 0010 point 7): the kernel, the module that declares or registers it, or the
 * module that declares it (its own actions, and its collections' as content registers them). `decide` asks the owner
 * whether it is switched off. The two kinds are the sources of decision 0019 point 15.1: a module is built in, a module
 * installed.
 */
export type ActionOwner = { kind: 'kernel' } | { kind: 'module', name: string } | { kind: 'package', name: string }

const KERNEL_OWNER: ActionOwner = { kind: 'kernel' }

/** The owner of every registered action and step, by action. */
const owners = new Map<string, ActionOwner>()

/** Who owns `action` (`ActionOwner`), or undefined for an action that is not registered and no step. */
export function ownerOf(action: string): ActionOwner | undefined {
  const owner = owners.get(action)
  return owner && { ...owner }
}

/** Whether the owner of `action` is switched off: a module that is off, or a module that is off or paused. */
function isSwitchedOff(action: string): boolean {
  const owner = owners.get(action)
  if (owner?.kind === 'package') return !isInstalledModuleOn(owner.name)
  if (owner?.kind === 'module') return moduleState(owner.name) !== 'on'
  return false
}

/** The lifts of the actions modules registered one by one at run time (`ActionLift`), by action. */
const lifts = new Map<string, ActionLift>()

/** Whether `cls` of `action` is lifted over one of `surfaces` (`ActionLift`). */
function lifted(action: string, cls: ActionClass, surfaces: readonly TokenSurface[]): boolean {
  const lift = lifts.get(action)
  return !!lift && lift.class === cls && surfaces.includes(lift.surface)
}

/** The classes of every registered action, the kernel's, the modules' (also those they register as they come) and the modules', by action. */
const declaredClasses = new Map<string, readonly ActionClass[]>()
/** The modules' steps with their classes (`ModulePermissions.steps`). */
const steps = new Map<string, readonly ActionClass[]>()
/** The kernel's and the modules' actions: what a module's `uses` may name besides collections' and its own. */
const coreActions = new Set<string>()
/** What core's own work holds of them (`ModulePermissions.system`, decision 0010 point 16). */
const systemGrants = new Set<string>()
/** Actions only a token of one kind holds (`ModulePermissions.tokenOnly`): a build token's report. */
const tokenOnly = new Map<string, ApiTokenKind>()
/** Who declared each namespace, the first word of an action: a module (`module team`) or a module, by name. */
const namespaceOwners = new Map<string, string>()
/** The modules' declarations as registered (`registerModulePermissions`), which `resetPermissions` registers again. */
const moduleDeclarations: ModulePermissions[] = []

/**
 * Throws until the modules have declared their permissions (`registerModulePermissions`). Deny by default would hide a
 * start that skipped them: every core action refused, every module name free, silently.
 */
export function assertModulesDeclared(): void {
  if (!moduleDeclarations.length) throw new Error('No module has declared its permissions: register them at start (registerModulePermissions)')
}

/** Whether `action` is one of the modules' steps (`ModulePermissions.steps`). */
export const isStep = (action: string): boolean => steps.has(action)

/** Every step the modules declare, in registration order. */
export function listSteps(): string[] {
  return [...steps.keys()]
}

/** What core's own work holds (decision 0010 point 16), in registration order. */
export function systemActions(): string[] {
  return [...systemGrants]
}

/** Whether `action` is a core action: the kernel's or a module's (`registerModulePermissions`), not a collection's or a module's. */
export const isCoreAction = (action: string): boolean => coreActions.has(action)

/** The core actions, the kernel's and the modules', in registration order. */
export function listCoreActions(): string[] {
  return [...coreActions]
}

/** Whether a namespace's declarer is core: the kernel or a module, not a module. */
const isCoreDeclarer = (declarer: string): boolean => declarer === 'the kernel' || declarer.startsWith('module ')

/** Whether `action` is named as a module registers its actions as they come (`ModulePermissions.registers`). */
const isRegisteredAsItComes = (action: string): boolean => moduleDeclarations.some(declaration => declaration.registers?.test(action) ?? false)

/** The namespaces core declares, the kernel's and the modules' (`ModulePermissions.namespaces`), A–Z; no module's. */
export function declaredNamespaces(): string[] {
  return [...namespaceOwners].filter(([, declarer]) => isCoreDeclarer(declarer)).map(([namespace]) => namespace).sort()
}

/**
 * The classes of an action as it was registered: the kernel's, a module's (also one it registers as it comes, such as
 * a collection's), a module's, or a step's. An unknown action has none, and is refused for being unknown (`decide`).
 */
export function classesOf(action: string): readonly ActionClass[] {
  return declaredClasses.get(action) ?? steps.get(action) ?? []
}

/** Whether `action` is registered now (`listActions`). */
export const isRegistered = (action: string): boolean => registered.has(action)

/**
 * The class that keeps `action` from `holder` (`CEILINGS`), or null when the ceiling allows it. Over `surfaces` (the
 * token's), a class the action's lift names there does not keep it (`ActionLift`).
 */
export function ceilingOf(holder: Holder, action: string, surfaces: readonly TokenSurface[] = []): ActionClass | null {
  const refused = CEILINGS[holder]
  return classesOf(action).find(cls => refused.includes(cls) && !lifted(action, cls, surfaces)) ?? null
}

/**
 * Whether `holder` may ever hold `action` (`ceilingOf`); grants decide whether it does. With `surfaces`, as a token
 * accepted there holds it (`ActionLift`).
 */
export function mayHold(holder: Holder, action: string, surfaces: readonly TokenSurface[] = []): boolean {
  return ceilingOf(holder, action, surfaces) === null
}

/** What is wrong with an action's classes as a manifest declares them, or null: a list of known classes. */
export function actionClassesProblem(action: string, classes: unknown): string | null {
  if (!Array.isArray(classes)) return `"${action}" needs its classes: a list of ${ACTION_CLASSES.join(', ')} (an empty list for none)`
  const unknown = classes.filter(cls => !(ACTION_CLASSES as readonly unknown[]).includes(cls))
  return unknown.length ? `"${action}" has unknown classes: ${unknown.join(', ')}` : null
}

/**
 * What is wrong with an action a module lists in `uses` (decision 0011), or null: it must be a core action (the
 * kernel's or a module's), one named as a module registers them as they come (`ModulePermissions.registers`: a
 * collection's), or one of the module's own, and never one a module may not hold (`CEILINGS.package`). Whether an action registered as it comes
 * exists, and its classes, are only known once the catalog is registered (`setModuleGrants` checks again then).
 */
export function moduleUseProblem(plugin: string, action: string): string | null {
  if (typeof action !== 'string' || !action) return 'uses must list action names'
  if (!mayHold('package', action)) return `"${action}" can never be granted to a plugin`
  if (coreActions.has(action) || isRegisteredAsItComes(action) || action.startsWith(`${plugin}.`)) return null
  return `"${action}" in uses is not a core action, a collection's or one of the plugin's own`
}

/** Every known action: the kernel's, then the modules', collections' and modules' in registration order. */
const registered = new Set<string>()
/** Effective grants per role: admin every registered action, the editor and AI roles what declarations grant them. */
const grants = new Map<Role, Set<string>>()

/**
 * What each module's actor may do (decision 0011): exactly its manifest's `uses`, set by the module loader. A grant
 * stays while its action is unregistered (the content model registering again); `can` refuses the action until then.
 */
const moduleGrants = new Map<string, Set<string>>()

/**
 * Gives a module's actor exactly these actions (decision 0011), replacing what it had. Throws for an action that is
 * not registered, can never be granted to a module, or is another module's (`moduleUseProblem`): the module loader
 * calls it once the catalog is registered, and a throw there brings back the modules loaded before.
 */
export function setModuleGrants(plugin: string, uses: readonly string[]): void {
  const problems = uses.flatMap((action) => {
    const problem = moduleUseProblem(plugin, action)
    if (problem) return [problem]
    return registered.has(action) ? [] : [`"${action}" in uses is not an action SHADE knows`]
  })
  if (problems.length) throw new Error(`Module "${plugin}": ${problems.join('; ')}`)
  moduleGrants.set(plugin, new Set(uses))
}

/** Forgets one module's grants (an untrusted module that is gone). */
export function forgetModuleGrants(plugin: string): void {
  moduleGrants.delete(plugin)
}

/** Forgets every module's grants (the module loader, before the catalog loads again). */
export function clearModuleGrants(): void {
  moduleGrants.clear()
}

/** The actions a module's actor holds, A–Z (none when it declared none). */
export function moduleGrantsOf(plugin: string): string[] {
  return [...moduleGrants.get(plugin) ?? []].sort()
}

/** The ceiling holder of a role that default grants go to: `editor` is any other team role's, `ai` its own. */
const GRANTABLE_HOLDER: Readonly<Record<GrantableRole, Holder>> = { editor: 'member', ai: 'ai' }

/**
 * Registers a module's actions with their classes, and its default role grants. Called by the module loader at
 * startup, in SHADE (server and — for `useCan` — the client, from the same module manifests).
 * - Every action must be namespaced `<moduleName>.…`, not registered yet, and declared with its classes (decision
 *   0010 point 4: a list, empty for none). Throws otherwise, and for a namespace another declarer holds.
 * - Throws until the modules have declared theirs (`assertModulesDeclared`), so a module never takes a namespace first.
 * - admin is granted every registered action automatically; `grants.admin` is ignored.
 * - Granting a module action to `ai` is the module author's explicit decision (MCP exposure is separate).
 * - A default grant above the role's ceiling (an `admin` action to editors, a `never-ai` one to `ai`) throws.
 * - Nothing can be granted to `plugin` this way: a module actor holds only its own module's `uses` (decision 0011).
 */
export function registerActions<N extends string>(
  moduleName: N,
  actions: Readonly<Partial<Record<NoInfer<Extract<Action, ModuleActionName<N>>>, readonly ActionClass[]>>>,
  roleGrants: Partial<Record<GrantableRole, readonly NoInfer<Extract<Action, ModuleActionName<N>>>[]>> = {}
): void {
  assertModulesDeclared()
  declareActions(moduleName, { kind: 'package', name: moduleName }, [moduleName], actions, roleGrants)
}

/**
 * Registers what `declarer` declares in `namespaces`, all or nothing: every action starts with one of them, which no
 * other declarer holds, is not registered yet and has its classes; every default grant names a registered or
 * declared action the role's ceiling allows. Throws otherwise, before anything is registered. Each action and step is
 * `owner`'s, or the module's that `moduleOwners` names for it.
 */
function declareActions(declarer: string, owner: ActionOwner, namespaces: readonly string[], actions: Readonly<Record<string, unknown>>, roleGrants: Readonly<Partial<Record<string, readonly string[]>>>, stepClasses: Readonly<Record<string, unknown>> = {}, ownLifts: ReadonlyMap<string, ActionLift> = new Map(), moduleOwners: ReadonlyMap<string, string> = new Map()): void {
  for (const namespace of namespaces) {
    const namespaceOwner = namespaceOwners.get(namespace)
    if (namespaceOwner !== undefined && namespaceOwner !== declarer) throw new Error(`Namespace "${namespace}" is already declared by ${namespaceOwner}`)
  }
  const declared = [...Object.entries(actions), ...Object.entries(stepClasses)]
  for (const [action, classes] of declared) {
    if (!namespaces.some(namespace => action.startsWith(`${namespace}.`))) throw new Error(`Action "${action}" must start with ${namespaces.map(namespace => `"${namespace}."`).join(' or ')}`)
    if (registered.has(action) || steps.has(action)) throw new Error(`Action "${action}" is already registered`)
    // A lift is a module's only (`registerModuleActions`): a module's action is its list of classes, nothing more.
    if (typeof classes === 'object' && classes !== null && Object.hasOwn(classes, 'lift')) throw new Error(`Action "${action}" declares a lift: only a module may lift a class`)
    const problem = actionClassesProblem(action, classes)
    if (problem) throw new Error(problem)
    const lift = ownLifts.get(action)
    if (lift && !(classes as readonly ActionClass[]).includes(lift.class)) throw new Error(`Action "${action}" lifts ${lift.class}, which is not one of its classes`)
  }
  for (const role of Object.keys(roleGrants)) {
    if (role !== 'admin' && (role === 'package' || role === 'system' || role === 'program' || !Object.hasOwn(GRANTABLE_HOLDER, role))) throw new Error(`Cannot grant actions to the ${role} role`)
  }
  // The grants are checked before anything is registered, so a refused one leaves nothing half done.
  const own = new Map(Object.entries(actions) as [string, readonly ActionClass[]][])
  for (const [role, list] of Object.entries(roleGrants) as [GrantableRole | 'admin', readonly string[]][]) {
    if (role === 'admin') continue
    for (const action of list) {
      if (!registered.has(action) && !own.has(action)) throw new Error(`Cannot grant unregistered action "${action}"`)
      // An action whose class is lifted may be granted past it: it is held only over the lift's surface (`decide`).
      const holder = GRANTABLE_HOLDER[role]
      const lift = ownLifts.get(action) ?? lifts.get(action)
      const refused = (own.get(action) ?? classesOf(action)).find(cls => CEILINGS[holder].includes(cls) && lift?.class !== cls)
      if (refused) throw new Error(`Cannot grant "${action}" to the ${role} role: it is ${refused}`)
    }
  }
  for (const namespace of namespaces) namespaceOwners.set(namespace, declarer)
  for (const [action, classes] of Object.entries(stepClasses) as [string, readonly ActionClass[]][]) {
    steps.set(action, [...classes])
    owners.set(action, owner)
  }
  for (const [action, classes] of own) {
    const plugin = moduleOwners.get(action)
    owners.set(action, plugin === undefined ? owner : { kind: 'package', name: plugin })
    registered.add(action)
    declaredClasses.set(action, [...classes])
    grants.get('admin')!.add(action)
  }
  for (const [action, lift] of ownLifts) lifts.set(action, { ...lift })
  for (const [role, list] of Object.entries(roleGrants) as [Role, readonly string[]][]) {
    if (role === 'admin') continue
    for (const action of list) grants.get(role)!.add(action)
  }
}

/**
 * Registers the modules' permissions (`shade/exports/permissions.ts`, decision 0019 point 1.3): their actions with
 * their classes, default grants, system grants, steps and token-only actions, in the order given. The server does it at
 * start before any module loads (`register-modules.ts`), the admin before the modules' (`module-permissions.ts`). A
 * module registered already is skipped when it is the same declaration and refused when it is another; anything wrong
 * throws before that module registers anything.
 */
export function registerModulePermissions(declarations: readonly ModulePermissions[]): void {
  for (const declaration of declarations) {
    const known = moduleDeclarations.find(kept => kept.module === declaration.module)
    if (known === declaration) continue
    if (known) throw new Error(`Module "${declaration.module}" has declared its permissions already`)
    applyModule(declaration)
    moduleDeclarations.push(declaration)
  }
}

function applyModule(declaration: ModulePermissions): void {
  const { module, namespaces, actions, grants: roleGrants = {}, system = [], shared = [], steps: stepClasses = {}, tokenOnly: onlyFor = {} } = declaration
  if (!namespaces.length) throw new Error(`Module "${module}" declares no namespace`)
  // `test()` with the g or y flag keeps its place between calls, so the same name would pass once and fail the next time.
  if (declaration.registers && /[gy]/.test(declaration.registers.flags)) throw new Error(`Module "${module}" registers its actions by a pattern with the g or y flag`)
  const own = (action: string) => Object.hasOwn(actions, action)
  const granted = Object.values(roleGrants).flatMap(list => list ?? [])
  const strays = [...new Set([...granted, ...system, ...shared, ...Object.keys(onlyFor)])].filter(action => !own(action))
  if (strays.length) throw new Error(`Module "${module}" names actions it does not declare: ${strays.join(', ')}`)
  declareActions(`module ${module}`, { kind: 'module', name: module }, namespaces, actions, roleGrants, stepClasses)
  for (const action of Object.keys(actions)) coreActions.add(action)
  for (const action of system) systemGrants.add(action)
  for (const [action, kind] of Object.entries(onlyFor) as [string, ApiTokenKind][]) tokenOnly.set(action, kind)
}

/**
 * Registers actions a module adds one by one at run time, beside its declaration (`registerModulePermissions`): content's
 * collections, as the content model is registered. Each is named as the declaration's `registers` says, has its classes,
 * may lift one of them on one token surface (`ActionLift`) and may be held by core's own work (`system`); default
 * grants as in a declaration. Each belongs to the module itself, or to the installed module its `plugin` names (`ownerOf`: that module's
 * collection). They are no core actions (`isCoreAction`): `unregisterActions` forgets them again. Throws
 * for a module that has not declared its permissions, and as `registerActions` does, before anything is registered.
 */
export function registerModuleActions(module: string, actions: Readonly<Record<string, ModuleAction>>, roleGrants: Readonly<Partial<Record<GrantableRole, readonly string[]>>> = {}): void {
  const declaration = moduleDeclarations.find(kept => kept.module === module)
  if (!declaration) throw new Error(`Module "${module}" has not declared its permissions`)
  const stray = Object.keys(actions).find(action => !declaration.registers?.test(action))
  if (stray !== undefined) throw new Error(`Action "${stray}" is not named as the module "${module}" registers its actions (registers)`)
  const classes: Record<string, unknown> = {}
  const ownLifts = new Map<string, ActionLift>()
  const moduleOwners = new Map<string, string>()
  for (const [action, entry] of Object.entries(actions)) {
    classes[action] = entry.classes
    if (entry.lift) ownLifts.set(action, entry.lift)
    if (entry.plugin !== undefined) moduleOwners.set(action, entry.plugin)
  }
  declareActions(`module ${module}`, { kind: 'module', name: module }, declaration.namespaces, classes, roleGrants, {}, ownLifts, moduleOwners)
  for (const [action, entry] of Object.entries(actions)) if (entry.system) systemGrants.add(action)
}

/** The kernel's own actions (`KERNEL_ACTIONS`): registered first, and again by every reset. */
function registerKernelActions(): void {
  for (const [action, classes] of Object.entries(KERNEL_ACTIONS)) {
    namespaceOwners.set(action.split('.')[0]!, 'the kernel')
    owners.set(action, KERNEL_OWNER)
    registered.add(action)
    declaredClasses.set(action, classes)
    coreActions.add(action)
    grants.get('admin')!.add(action)
  }
}

/**
 * Forgets actions a module declared or registered at run time (`registerModuleActions`), with their owners, grants
 * and lifts (the module loader, before the catalog loads again; content, before the content model registers again).
 */
export function unregisterActions(actions: readonly string[]): void {
  for (const action of actions) {
    const namespace = action.split('.')[0]!
    const declarer = namespaceOwners.get(namespace)
    if (declarer !== undefined && !isCoreDeclarer(declarer)) namespaceOwners.delete(namespace)
    registered.delete(action)
    owners.delete(action)
    declaredClasses.delete(action)
    lifts.delete(action)
    systemGrants.delete(action)
    for (const granted of grants.values()) granted.delete(action)
  }
}

/** Every registered action: the kernel's first, then the modules', collections' and modules' in registration order. */
export function listActions(): string[] {
  return [...registered]
}

/**
 * The actions a built-in role holds now (decision 0010 point 3: roles of origin `core`), A–Z: the admin every
 * registered action, the editor and AI roles their defaults with what collections and modules grant them.
 */
export function builtInGrantsOf(role: GrantableRole | 'admin'): string[] {
  return [...grants.get(role) ?? []].sort()
}

/**
 * The `fields` condition's kind (decision 0010 point 18): a field a grant leaves only to read (`read`) or not to see at
 * all (`hidden`). Changing it is the grant's own action, so it is never stored. Content applies it to its collections
 * (`features/entries/shared/permissions.ts`).
 */
export type FieldRule = 'read' | 'hidden'

/**
 * The `entries` condition's kind (decision 0010 point 19): the entries a grant reaches, those sharing a group with the
 * member, or their own (`group`), or only those they created (`own`). Every entry is the default and is never stored.
 */
export type EntryLimit = 'group' | 'own'

/**
 * The action that lets a module role's holder give and take that module's roles on the Team screen (decision 0010
 * point 3, was a role's `manages`). Its grant always names the roles (`roles`); without them it gives nothing. Only a
 * module's team role holds it, and only for roles of the same module.
 */
export const TEAM_ROLES_GIVE = 'team.roles.give'

/**
 * One grant of a role (decision 0010 point 2): an action, narrowed by conditions. `fields`: per top-level field, `read`
 * or `hidden`; `entries`: `own` or `group`; `roles` (`team.roles.give` only): the roles, by key, it gives. A condition
 * only narrows. Which actions take `fields` and `entries` is their module's to say (content: a collection's actions,
 * `entries` on its update, delete and publish; a module: its own, `conditionsOf`).
 */
export interface Grant {
  action: string
  fields?: Record<string, FieldRule>
  entries?: EntryLimit
  roles?: string[]
}

/**
 * Custom roles by key (decision 0010): each role's grants by action. Set from the database by the API, and by the admin
 * for the signed-in user's own role. Module roles (decision 0010 point 3) are custom roles of origin `package:<name>`.
 */
const customGrants = new Map<string, ReadonlyMap<string, Grant>>()
const customNames = new Map<string, string>()
/** Module roles: the module that declares each. */
const customModules = new Map<string, string>()

/** A custom role as the permission check keeps it; `plugin` for a module's role only. */
export interface KeptCustomRole {
  key: string
  name: string
  grants: Grant[]
  plugin?: string
}

/** A custom role to keep (`setCustomRoles`): its grants, as stored. */
export interface CustomRoleGrants {
  key: string
  name?: string
  plugin?: string | null
  grants: readonly Grant[]
}

/**
 * Replaces the custom roles, as the team keeps them (`team_roles`). Grants of actions that are not registered (a
 * removed module) are simply never held.
 */
export function setCustomRoles(roles: readonly CustomRoleGrants[]): void {
  customGrants.clear()
  customNames.clear()
  customModules.clear()
  for (const role of roles) {
    customGrants.set(role.key, new Map(role.grants.map(grant => [grant.action, grant])))
    customNames.set(role.key, role.name ?? role.key)
    if (role.plugin) customModules.set(role.key, role.plugin)
  }
}

/** A custom role as last set (`setCustomRoles`), or null when unknown. */
export function customRoleOf(key: string): KeptCustomRole | null {
  const grants = customGrants.get(key)
  if (!grants) return null
  const plugin = customModules.get(key)
  return { key, name: customNames.get(key) ?? key, grants: [...grants.values()], ...(plugin ? { plugin } : {}) }
}

/** The grants of the actor's custom role, when they are an editor with one. */
function customGrantsOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined): ReadonlyMap<string, Grant> | undefined {
  return actor?.customRole && actor.role === 'editor' ? customGrants.get(actor.customRole) : undefined
}

/**
 * The actor's grant of `action` with its conditions (decision 0010 point 2): their custom role's, or null when no
 * custom role of theirs grants it. Only an editor with a custom role has conditions, and every token of theirs
 * the same, since a token acts within its owner's role. Admins, editors with the defaults, AI team members, modules,
 * programs and core's own work have none. What a condition means for an action is its module's to apply.
 */
export function conditionOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, action: string): Grant | null {
  return customGrantsOf(actor)?.get(action) ?? null
}

/**
 * The roles the actor may give and take on the Team screen through `team.roles.give` (decision 0010 point 3): those its
 * grant names, when `decide` allows the action (a person signed in, never a token); none otherwise.
 */
export function givableRolesOf(actor: DecidingActor | null | undefined): readonly string[] {
  if (!actor || !decide(actor, TEAM_ROLES_GIVE).allowed) return []
  return customGrantsOf(actor)?.get(TEAM_ROLES_GIVE)?.roles ?? []
}

/** Who created an entry and the groups it belongs to: what an entry limit is checked against. */
export interface EntryOwnership {
  createdBy: string | null
  groups: readonly string[]
}

/**
 * Whether an entry is within a limit for the team member `memberId` in the groups `memberGroups`: every entry without a
 * limit; with `own`, those they created; with `group`, those sharing at least one group with them, and their own.
 */
export function withinEntryLimit(limit: EntryLimit | null, memberId: string, entry: EntryOwnership, memberGroups: readonly string[]): boolean {
  if (!limit) return true
  if (entry.createdBy === memberId) return true
  return limit === 'group' && entry.groups.some(group => memberGroups.includes(group))
}

/**
 * `can` for one entry (decision 0010 point 19): the action, and for editing, deleting or publishing a collection's entry
 * also the actor's entry limit on that collection, given the entry's creator and groups and the actor's own groups.
 */
export function canOnEntry(actor: Pick<Actor, 'id' | 'role' | 'readOnly' | 'customRole' | 'token' | 'plugin' | 'uses'> | null | undefined, action: Action, entry: EntryOwnership, actorGroups: readonly string[]): boolean {
  return !!actor && decide(actor, action, { entry, groups: actorGroups }).allowed
}

/**
 * Which API a token is accepted on (decision 0010 point 5): the content API (`/api/v1/content`, and a build's report),
 * the data API (`/api/v1/data`), the admin API by bearer, or MCP (`/api/mcp`).
 */
export type TokenSurface = 'content' | 'data' | 'admin' | 'mcp'

/** A team member's token as `decide` reads it: its kind and the actions chosen for it. */
type ActorToken = NonNullable<Actor['token']>

/**
 * Each token kind as a preset (decision 0010 point 5): the surfaces it is accepted on, and its own set, what it may
 * hold whatever its member may: a read token every `….read` action; a build token those and what a module declares
 * only a build token holds (`tokenOnly`: the delivery's build report); a data token the actions chosen for it (content
 * chooses its collections', `dataTokenActions`, decision 0010); an automation
 * token the actions chosen for it (`api_tokens.actions`, decision 0010 point 14); an MCP token whatever its `ai`
 * member may. A program's token carries the program, its own principal (decision 0006 point 2), never a team member.
 */
export const TOKEN_PRESETS: Readonly<Record<ApiTokenKind, { surfaces: readonly TokenSurface[], holds: (action: string, token: ActorToken) => boolean }>> = {
  read: { surfaces: ['content'], holds: action => action.endsWith('.read') },
  build: { surfaces: ['content'], holds: action => action.endsWith('.read') || tokenOnly.get(action) === 'build' },
  data: { surfaces: ['data'], holds: (action, token) => token.actions.includes(action) },
  automation: { surfaces: ['admin'], holds: (action, token) => token.actions.includes(action) },
  mcp: { surfaces: ['mcp'], holds: () => true },
  program: { surfaces: ['content', 'data'], holds: () => false }
}

/** What `decide` reads of an actor: who it is and, for a token, what the token itself allows. */
export type DecidingActor = Pick<Actor, 'role' | 'readOnly' | 'customRole' | 'token' | 'plugin' | 'uses'> & { id?: string }

/** One entry an action is decided on (`canOnEntry`): its creator and groups, and the actor's own groups. */
export interface DecideTarget {
  entry: EntryOwnership
  groups: readonly string[]
}

/**
 * Why `decide` refused (decision 0010 point 7), checked in this order: the action's owner, a module or a module, is
 * switched off (`switched-off`), a ceiling keeps the action from the actor (`ceiling`, with the class), the actor holds
 * no grant of it or it is unknown (`not-granted`), or a condition of the grant leaves this entry out (`condition`).
 */
export type Refusal = 'switched-off' | 'ceiling' | 'not-granted' | 'condition'

export type Decision = { allowed: true } | { allowed: false, reason: Refusal, class?: ActionClass }

const ALLOWED: Decision = { allowed: true }

/** The holders an actor counts as for the ceilings: one, and a token also as its member's role. */
export function holdersOf(actor: DecidingActor): Holder[] {
  if (actor.role === 'system' || actor.role === 'package' || actor.role === 'program') return [actor.role]
  const role: Holder = actor.role === 'admin' ? 'admin' : actor.role === 'ai' ? 'ai' : 'member'
  return actor.token ? ['token', role] : [role]
}

/**
 * Whether the actor's grants hold `action`: core's own work what the modules declare or register as `system`
 * (decision 0010 point 16); a module's actor its manifest's `uses` (decision 0011), reading only for its read models (decision 0012); a
 * program its declaration's `uses` (decision 0006 point 2); a token its own set (`TOKEN_PRESETS`; a token-only action
 * only that kind's, which nothing else ever holds) and then its member's role; a team member their role's: a custom
 * role's exactly (an unknown one none), else the built-in role's. Every principal but core's own work holds a step
 * (`ModulePermissions.steps`), whatever its token's own set: only the step's ceiling limits it.
 */
function holds(actor: DecidingActor, action: string): boolean {
  if (isStep(action)) return actor.role !== 'system'
  if (actor.role === 'system') return systemGrants.has(action)
  if (actor.role === 'package') {
    if (actor.readOnly && !action.endsWith('.read')) return false
    return !!actor.plugin && (moduleGrants.get(actor.plugin)?.has(action) ?? false)
  }
  if (actor.role === 'program') return actor.uses?.includes(action) ?? false
  if (actor.token && !TOKEN_PRESETS[actor.token.kind].holds(action, actor.token)) return false
  const onlyFor = tokenOnly.get(action)
  if (onlyFor && actor.token?.kind !== onlyFor) return false
  if (actor.customRole && actor.role === 'editor') return customGrants.get(actor.customRole)?.has(action) ?? false
  return grants.get(actor.role)?.has(action) ?? false
}

/**
 * The one permission decision (decision 0010 point 7): whether `actor` may perform `action`, on `target` when given,
 * and if not, why. Checked in order: switched off (its owner, `ownerOf`: a module that is off, decision 0011, or a
 * module that is off or paused, decision 0019 point 3; never the kernel), the ceiling of each holder the actor counts
 * as (`CEILINGS`: an admin's read token is a token, so never `in-person`), the grants (`holds`; an unknown action is
 * never held), then the grant's condition on the entry (an entry limit, decision 0010 point 19, for editing, deleting
 * and publishing). Maintenance is checked per request, before any service.
 */
export function decide(actor: DecidingActor, action: string, target?: DecideTarget): Decision {
  assertModulesDeclared()
  if (isSwitchedOff(action)) return { allowed: false, reason: 'switched-off' }
  if (!registered.has(action) && !isStep(action)) return { allowed: false, reason: 'not-granted' }
  // A token's surfaces are where an action's lift applies (`ActionLift`, decision 0010 point 4).
  const surfaces = actor.token ? TOKEN_PRESETS[actor.token.kind].surfaces : []
  for (const holder of holdersOf(actor)) {
    const refused = ceilingOf(holder, action, surfaces)
    if (refused) return { allowed: false, reason: 'ceiling', class: refused }
  }
  if (!holds(actor, action)) return { allowed: false, reason: 'not-granted' }
  if (target && !withinEntryLimit(entriesConditionOf(actor, action), actor.id ?? '', target.entry, target.groups)) {
    return { allowed: false, reason: 'condition' }
  }
  return ALLOWED
}

/**
 * The `entries` condition of the actor's grant of `action` (decision 0010 point 2, `conditionOf`): `own`, `group`, or
 * null for every entry. Content keeps it on a collection's update, delete and publish (`entryLimitOf`); a module
 * applies it to its own tables (the SDK's `conditionsOf`). Read per action: for a collection this is right because a
 * role's conditions are the same on each of the collection's grants (the role service's `checkGrants` refuses others).
 */
export function entriesConditionOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, action: string): EntryLimit | null {
  return conditionOf(actor, action)?.entries ?? null
}

/** True when `actor` may perform `action` (`decide`); anonymous (`null`) actors never may. */
export function can(actor: DecidingActor | null | undefined, action: Action): boolean {
  return !!actor && decide(actor, action).allowed
}

/**
 * Throws UNAUTHORIZED for anonymous callers and FORBIDDEN when `decide` refuses `action` (a `permissionRefused`, which
 * the API counts per actor, decision 0018). The first line of every core service. Narrows `actor` to non-null. With
 * `target` (an entry, its creator and groups, and the actor's own groups), also the grant's `entries` condition on it.
 */
export function assertCan(actor: Actor | null | undefined, action: Action, target?: DecideTarget): asserts actor is Actor {
  if (!actor) throw unauthorized()
  const decision = decide(actor, action, target)
  if (!decision.allowed) {
    const { reason } = decision
    if (actor.role === 'package') throw permissionRefused(action, `Module "${actor.plugin ?? ''}" may not perform "${action}": it is not in the manifest's uses`, { plugin: actor.plugin, reason })
    if (actor.role === 'system') throw permissionRefused(action, `Core's own work (${actor.name}) may not perform "${action}": it is not among the modules' system grants`, { reason })
    if (actor.role === 'program') throw permissionRefused(action, `Program "${actor.program ?? ''}" may not perform "${action}": it is not in its declaration's uses`, { reason })
    if (actor.token?.kind === 'automation') throw permissionRefused(action, `This automation token may not perform "${action}": it is not among its actions, or its owner may no longer do it`, { reason })
    throw permissionRefused(action, `Your role (${actor.customRole && actor.role === 'editor' ? actor.customRole : actor.role}) may not perform "${action}"`, { reason })
  }
}

/**
 * For services any signed-in user may call without an action of their own (their own account, the sidebar's module
 * list): UNAUTHORIZED for anonymous callers, FORBIDDEN for a module's own actor (decision 0011),
 * which is nobody signed in and holds only what its `uses` lists, for core's own work and for a program's token
 * (decision 0006 point 2). Narrows `actor` to non-null.
 */
export function assertSignedIn(actor: Actor | null | undefined): asserts actor is Actor {
  if (!actor) throw unauthorized()
  if (actor.role === 'package') throw forbidden(`Module "${actor.plugin ?? ''}" acts as itself, not as a signed-in user`)
  if (actor.role === 'system') throw forbidden({ key: 'common.errors.systemNotUser' }, 'Core\'s own work is not a signed-in user')
  if (actor.role === 'program') throw forbidden({ key: 'common.errors.programNotUser' }, 'A program acts as itself, not as a signed-in user')
}

/**
 * For what a person does on their own account (password, two-factor, email, name, language) and for signing in again:
 * `assertSignedIn`, and FORBIDDEN for an automation token (decision 0010 point 14), which acts for its owner but is
 * never them. Narrows `actor` to non-null.
 */
export function assertInPerson(actor: Actor | null | undefined): asserts actor is Actor {
  assertSignedIn(actor)
  if (actor.token?.kind === 'automation') throw forbidden({ key: 'common.errors.automationNotOwnAccount' }, 'An automation token never acts on its owner\'s own account')
}

/** Test helper: restores the core-only permission state: the kernel's actions and the modules' declarations. */
export function resetPermissions(): void {
  registered.clear()
  owners.clear()
  for (const role of ['admin', 'editor', 'ai', 'package', 'system', 'program'] as const) grants.set(role, new Set())
  declaredClasses.clear()
  steps.clear()
  lifts.clear()
  coreActions.clear()
  systemGrants.clear()
  tokenOnly.clear()
  namespaceOwners.clear()
  registerKernelActions()
  for (const declaration of moduleDeclarations) applyModule(declaration)
  customGrants.clear()
  customNames.clear()
  customModules.clear()
  moduleGrants.clear()
}

resetPermissions()
