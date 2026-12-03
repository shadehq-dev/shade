// Pure configuration: browser-safe imports only, so the admin SPA can use it (`useCan`)
// without pulling database code into the browser bundle.
import type { Actor, ApiTokenKind, GrantableRole, Role } from './actor.ts'
import { ACTION_CLASSES, KERNEL_ACTIONS, type Action, type ActionClass, type PluginActionName } from './actions.ts'
import { forbidden, permissionRefused, unauthorized } from './errors.ts'
import type { ModulePermissions } from './module.ts'
import { isAvailable } from './plugins/switch.ts'

/**
 * What each role holds before any declaration. Deny by default: an action no grant names is refused.
 *
 * - admin: every registered action, the kernel's, the modules', the collections' and the plugins'.
 * - editor and ai: nothing here. The modules grant them their defaults in their declarations
 *   (`defineModulePermissions`, gathered in `shade/exports/permissions.ts`), collections and plugins theirs.
 * - plugin: nothing. A plugin actor holds only what its manifest lists in `uses` (decision 0011, `setPluginGrants`).
 * - system: nothing by role. Core's own work holds what the modules declare as `system` (decision 0010 point 16).
 * - program: nothing. A program's actor holds only what its approved declaration lists in `uses` (decision 0006 point 2).
 */
export const ROLE_PERMISSIONS = { admin: 'all', plugin: [], system: [], program: [] } as const satisfies Readonly<Record<Exclude<Role, GrantableRole>, 'all' | readonly []>>

/** The verbs the system holds on every collection (decision 0010 point 16): reading the site's public addresses. */
const SYSTEM_COLLECTION_VERBS = new Set(['read'])

/**
 * Who may hold an action, as the ceilings see it (decision 0010 point 1): the admin role, any other team role (the
 * editor defaults, a custom role, a plugin's team role), the AI role, a token of a team member (which also counts as its
 * member's role), a plugin's own actor, a program, and core's own work. Accounts hold abilities, never actions (0009).
 */
export type Holder = 'admin' | 'member' | 'ai' | 'token' | 'plugin' | 'program' | 'system'

/**
 * The classes each holder may never hold (decision 0010 point 4), whatever its grants say: the one table that replaced
 * the admin-only, plugin-forbidden, MCP-forbidden and automation-forbidden lists. A token is checked as itself and as
 * its member's role. Core's own work has no ceiling: it holds exactly the modules' `system` grants and reading collections.
 */
export const CEILINGS: Readonly<Record<Holder, readonly ActionClass[]>> = {
  admin: [],
  member: ['admin'],
  ai: ['admin', 'never-ai'],
  token: ['in-person', 'reauth'],
  plugin: ['admin', 'never-plugin', 'in-person', 'reauth'],
  program: ['admin', 'never-plugin', 'in-person', 'reauth'],
  system: []
}

const COLLECTION_ACTION = /^collections\.([a-z][a-z0-9-]*)\.(read|create|update|publish|delete)$/

/**
 * What every collection's verb carries (decision 0010 point 4): nobody but a person publishes or deletes entries. The
 * one exception is decided per call, not here: the AI's MCP token moving to the trash the entries of a collection that
 * says `aiDeletes` (`liftedOverMcp`; restoring and purging stay a person's, `features/entries/server/trash.ts`).
 */
const COLLECTION_VERB_CLASSES: Readonly<Record<string, readonly ActionClass[]>> = { publish: ['never-ai'], delete: ['never-ai'] }

/** The classes a collection's definition adds to every verb of it (`classes`), by slug; set with its actions. */
const collectionClasses = new Map<string, readonly ActionClass[]>()

/**
 * The collections whose definition lets the AI delete their entries (`aiDeletes`, decision 0010 point 4 as amended on
 * 27 November 2026): their `delete`'s `never-ai` is lifted over the AI member's MCP token only (`liftedOverMcp`), and
 * entries' `can()` then asks for a context core made for the plugin that owns the collection. On every other route (a
 * data token, the admin's API) it holds. Publishing's always does.
 */
const aiDeletable = new Set<string>()

/** Whether `cls` of `action` is lifted for `holder` over the AI's MCP token: `never-ai` on an `aiDeletes` collection's delete. */
function liftedOverMcp(holder: Holder, action: string, cls: ActionClass): boolean {
  if (holder !== 'ai' || cls !== 'never-ai') return false
  const collection = COLLECTION_ACTION.exec(action)
  return !!collection && collection[2] === 'delete' && aiDeletable.has(collection[1]!)
}

/** The classes of the declared actions, the kernel's, the modules' and the plugins' (`permissions.actions`), by action. */
const declaredClasses = new Map<string, readonly ActionClass[]>()
/** The modules' steps with their classes (`ModulePermissions.steps`). */
const steps = new Map<string, readonly ActionClass[]>()
/** The kernel's and the modules' actions: what a plugin's `uses` may name besides collections' and its own. */
const coreActions = new Set<string>()
/** What core's own work holds of them (`ModulePermissions.system`, decision 0010 point 16). */
const systemGrants = new Set<string>()
/** Actions only a token of one kind holds (`ModulePermissions.tokenOnly`): a build token's report. */
const tokenOnly = new Map<string, ApiTokenKind>()
/** Who declared each namespace, the first word of an action: a module (`module team`) or a plugin, by name. */
const namespaceOwners = new Map<string, string>()
/** The modules' declarations as registered (`registerModulePermissions`), which `resetPermissions` registers again. */
const moduleDeclarations: ModulePermissions[] = []

/**
 * Throws until the modules have declared their permissions (`registerModulePermissions`). Deny by default would hide a
 * start that skipped them: every core action refused, every plugin name free, silently.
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

/** What core's own work holds besides reading collections (decision 0010 point 16), in registration order. */
export function systemActions(): string[] {
  return [...systemGrants]
}

/** Whether `action` is a core action: the kernel's or a module's (`registerModulePermissions`), not a collection's or a plugin's. */
export const isCoreAction = (action: string): boolean => coreActions.has(action)

/** The core actions, the kernel's and the modules', in registration order. */
export function listCoreActions(): string[] {
  return [...coreActions]
}

/** Whether a namespace's declarer is core: the kernel or a module, not a plugin. */
const isCoreDeclarer = (declarer: string): boolean => declarer === 'the kernel' || declarer.startsWith('module ')

/** The namespaces core declares, the kernel's and the modules' (`ModulePermissions.namespaces`), A–Z; no plugin's. */
export function declaredNamespaces(): string[] {
  return [...namespaceOwners].filter(([, declarer]) => isCoreDeclarer(declarer)).map(([namespace]) => namespace).sort()
}

/**
 * The classes of an action: a declared one's (the kernel's, a module's, a plugin's), a step's, or a collection's: its
 * verb's, and those its definition adds once it is registered. An unknown action has none, and is refused for being
 * unknown (`decide`).
 */
export function classesOf(action: string): readonly ActionClass[] {
  const declared = declaredClasses.get(action) ?? steps.get(action)
  if (declared) return declared
  const collection = COLLECTION_ACTION.exec(action)
  if (collection) return [...COLLECTION_VERB_CLASSES[collection[2]!] ?? [], ...collectionClasses.get(collection[1]!) ?? []]
  return []
}

/** The class that keeps `action` from `holder` (`CEILINGS`), or null when the ceiling allows it. */
export function ceilingOf(holder: Holder, action: string, overMcp = false): ActionClass | null {
  const refused = CEILINGS[holder]
  return classesOf(action).find(cls => refused.includes(cls) && !(overMcp && liftedOverMcp(holder, action, cls))) ?? null
}

/**
 * Whether `holder` may ever hold `action` (`ceilingOf`); grants decide whether it does. With `overMcp`, as the AI's MCP
 * token holds it (`liftedOverMcp`).
 */
export function mayHold(holder: Holder, action: string, overMcp = false): boolean {
  return ceilingOf(holder, action, overMcp) === null
}

/** What is wrong with an action's classes as a manifest declares them, or null: a list of known classes. */
export function actionClassesProblem(action: string, classes: unknown): string | null {
  if (!Array.isArray(classes)) return `"${action}" needs its classes: a list of ${ACTION_CLASSES.join(', ')} (an empty list for none)`
  const unknown = classes.filter(cls => !(ACTION_CLASSES as readonly unknown[]).includes(cls))
  return unknown.length ? `"${action}" has unknown classes: ${unknown.join(', ')}` : null
}

/**
 * What is wrong with an action a plugin lists in `uses` (decision 0011), or null: it must be a core action (the
 * kernel's or a module's), a collection's (`collections.<slug>.<verb>`) or one of the plugin's own, and never one a plugin may not hold
 * (`CEILINGS.plugin`). Whether a collection's action exists, and the classes its definition adds, are only known once
 * the catalog is registered (`setPluginGrants` checks again then).
 */
export function pluginUseProblem(plugin: string, action: string): string | null {
  if (typeof action !== 'string' || !action) return 'uses must list action names'
  if (!mayHold('plugin', action)) return `"${action}" can never be granted to a plugin`
  if (coreActions.has(action) || COLLECTION_ACTION.test(action) || action.startsWith(`${plugin}.`)) return null
  return `"${action}" in uses is not a core action, a collection's or one of the plugin's own`
}

/** Every known action: the kernel's, then the modules', collections' and plugins' in registration order. */
const registered = new Set<string>()
/** Effective grants per role: admin every registered action, the editor and AI roles what declarations grant them. */
const grants = new Map<Role, Set<string>>()

/**
 * What each plugin's actor may do (decision 0011): exactly its manifest's `uses`, set by the plugin loader. A grant
 * stays while its action is unregistered (the content model registering again); `can` refuses the action until then.
 */
const pluginGrants = new Map<string, Set<string>>()

/**
 * Gives a plugin's actor exactly these actions (decision 0011), replacing what it had. Throws for an action that is
 * not registered, can never be granted to a plugin, or is another plugin's (`pluginUseProblem`): the plugin loader
 * calls it once the catalog is registered, and a throw there brings back the plugins loaded before.
 */
export function setPluginGrants(plugin: string, uses: readonly string[]): void {
  const problems = uses.flatMap((action) => {
    const problem = pluginUseProblem(plugin, action)
    if (problem) return [problem]
    return registered.has(action) ? [] : [`"${action}" in uses is not an action SHADE knows`]
  })
  if (problems.length) throw new Error(`Plugin "${plugin}": ${problems.join('; ')}`)
  pluginGrants.set(plugin, new Set(uses))
}

/** Forgets one plugin's grants (an untrusted plugin that is gone). */
export function forgetPluginGrants(plugin: string): void {
  pluginGrants.delete(plugin)
}

/** Forgets every plugin's grants (the plugin loader, before the catalog loads again). */
export function clearPluginGrants(): void {
  pluginGrants.clear()
}

/** The actions a plugin's actor holds, A–Z (none when it declared none). */
export function pluginGrantsOf(plugin: string): string[] {
  return [...pluginGrants.get(plugin) ?? []].sort()
}

/** The ceiling holder of a role that default grants go to: `editor` is any other team role's, `ai` its own. */
const GRANTABLE_HOLDER: Readonly<Record<GrantableRole, Holder>> = { editor: 'member', ai: 'ai' }

/**
 * Registers a plugin's actions with their classes, and its default role grants. Called by the plugin loader at
 * startup, in SHADE (server and — for `useCan` — the client, from the same module manifests).
 * - Every action must be namespaced `<pluginName>.…`, not registered yet, and declared with its classes (decision
 *   0010 point 4: a list, empty for none). Throws otherwise, and for a namespace another declarer holds.
 * - Throws until the modules have declared theirs (`assertModulesDeclared`), so a plugin never takes a namespace first.
 * - admin is granted every registered action automatically; `grants.admin` is ignored.
 * - Granting a module action to `ai` is the module author's explicit decision (MCP exposure is separate).
 * - A default grant above the role's ceiling (an `admin` action to editors, a `never-ai` one to `ai`) throws.
 * - Nothing can be granted to `plugin` this way: a plugin actor holds only its own plugin's `uses` (decision 0011).
 */
export function registerActions<N extends string>(
  pluginName: N,
  actions: Readonly<Partial<Record<NoInfer<Extract<Action, PluginActionName<N>>>, readonly ActionClass[]>>>,
  roleGrants: Partial<Record<GrantableRole, readonly NoInfer<Extract<Action, PluginActionName<N>>>[]>> = {}
): void {
  assertModulesDeclared()
  declareActions(pluginName, [pluginName], actions, roleGrants)
}

/**
 * Registers what `declarer` declares in `namespaces`, all or nothing: every action starts with one of them, which no
 * other declarer holds, is not registered yet and has its classes; every default grant names a registered or
 * declared action the role's ceiling allows. Throws otherwise, before anything is registered.
 */
function declareActions(declarer: string, namespaces: readonly string[], actions: Readonly<Record<string, unknown>>, roleGrants: Readonly<Partial<Record<string, readonly string[]>>>, stepClasses: Readonly<Record<string, unknown>> = {}): void {
  for (const namespace of namespaces) {
    const owner = namespaceOwners.get(namespace)
    if (owner !== undefined && owner !== declarer) throw new Error(`Namespace "${namespace}" is already declared by ${owner}`)
  }
  const declared = [...Object.entries(actions), ...Object.entries(stepClasses)]
  for (const [action, classes] of declared) {
    if (!namespaces.some(namespace => action.startsWith(`${namespace}.`))) throw new Error(`Action "${action}" must start with ${namespaces.map(namespace => `"${namespace}."`).join(' or ')}`)
    if (registered.has(action) || steps.has(action)) throw new Error(`Action "${action}" is already registered`)
    const problem = actionClassesProblem(action, classes)
    if (problem) throw new Error(problem)
  }
  for (const role of Object.keys(roleGrants)) {
    if (role !== 'admin' && (role === 'plugin' || role === 'system' || role === 'program' || !Object.hasOwn(GRANTABLE_HOLDER, role))) throw new Error(`Cannot grant actions to the ${role} role`)
  }
  // The grants are checked before anything is registered, so a refused one leaves nothing half done.
  const own = new Map(Object.entries(actions) as [string, readonly ActionClass[]][])
  for (const [role, list] of Object.entries(roleGrants) as [GrantableRole | 'admin', readonly string[]][]) {
    if (role === 'admin') continue
    for (const action of list) {
      if (!registered.has(action) && !own.has(action)) throw new Error(`Cannot grant unregistered action "${action}"`)
      // An `aiDeletes` collection's delete may be granted to `ai`: it is held over the AI's MCP token only (`decide`).
      const holder = GRANTABLE_HOLDER[role]
      const refused = (own.get(action) ?? classesOf(action)).find(cls => CEILINGS[holder].includes(cls) && !liftedOverMcp(holder, action, cls))
      if (refused) throw new Error(`Cannot grant "${action}" to the ${role} role: it is ${refused}`)
    }
  }
  for (const namespace of namespaces) namespaceOwners.set(namespace, declarer)
  for (const [action, classes] of Object.entries(stepClasses) as [string, readonly ActionClass[]][]) steps.set(action, [...classes])
  for (const [action, classes] of own) {
    registered.add(action)
    if (!action.startsWith('collections.')) declaredClasses.set(action, [...classes])
    grants.get('admin')!.add(action)
  }
  for (const [role, list] of Object.entries(roleGrants) as [Role, readonly string[]][]) {
    if (role === 'admin') continue
    for (const action of list) grants.get(role)!.add(action)
  }
}

/**
 * Registers the modules' permissions (`shade/exports/permissions.ts`, decision 0019 point 1.3): their actions with
 * their classes, default grants, system grants, steps and token-only actions, in the order given. The server does it at
 * start before any plugin loads (`register-modules.ts`), the admin before the plugins' (`plugin-permissions.ts`). A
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
  const own = (action: string) => Object.hasOwn(actions, action)
  const granted = Object.values(roleGrants).flatMap(list => list ?? [])
  const strays = [...new Set([...granted, ...system, ...shared, ...Object.keys(onlyFor)])].filter(action => !own(action))
  if (strays.length) throw new Error(`Module "${module}" names actions it does not declare: ${strays.join(', ')}`)
  declareActions(`module ${module}`, namespaces, actions, roleGrants, stepClasses)
  for (const action of Object.keys(actions)) coreActions.add(action)
  for (const action of system) systemGrants.add(action)
  for (const [action, kind] of Object.entries(onlyFor) as [string, ApiTokenKind][]) tokenOnly.set(action, kind)
}

/** The kernel's own actions (`KERNEL_ACTIONS`): registered first, and again by every reset. */
function registerKernelActions(): void {
  for (const [action, classes] of Object.entries(KERNEL_ACTIONS)) {
    namespaceOwners.set(action.split('.')[0]!, 'the kernel')
    registered.add(action)
    declaredClasses.set(action, classes)
    coreActions.add(action)
    grants.get('admin')!.add(action)
  }
}

/** Forgets actions a plugin registered, and their grants (the plugin loader, before the catalog loads again). */
export function unregisterActions(actions: readonly string[]): void {
  for (const action of actions) {
    const namespace = action.split('.')[0]!
    const declarer = namespaceOwners.get(namespace)
    if (declarer !== undefined && !isCoreDeclarer(declarer)) namespaceOwners.delete(namespace)
    registered.delete(action)
    declaredClasses.delete(action)
    for (const granted of grants.values()) granted.delete(action)
  }
}

/** Every registered action: the kernel's first, then the modules', collections' and plugins' in registration order. */
export function listActions(): string[] {
  return [...registered]
}

/**
 * The actions a built-in role holds now (decision 0010 point 3: roles of origin `core`), A–Z: the admin every
 * registered action, the editor and AI roles their defaults with what collections and plugins grant them.
 */
export function builtInGrantsOf(role: GrantableRole | 'admin'): string[] {
  return [...grants.get(role) ?? []].sort()
}

/**
 * What a team member may do with one field of a collection's entries (decision 0010 point 18): change it (`edit`), only
 * see it (`read`) or not see it at all (`hidden`). Set per top-level field; the fields inside a group, repeater or blocks
 * field follow it.
 */
export type FieldAccess = 'edit' | 'read' | 'hidden'
/** A field rule as kept: `edit` is the collection's own permission, so it is never stored. */
export type FieldRule = Exclude<FieldAccess, 'edit'>
/** A custom role's field rules: per collection slug, its top-level fields that are read only or hidden. */
export type FieldRules = Record<string, Record<string, FieldRule>>

/**
 * Which entries of a collection a team member may change (decision 0010 point 19): those sharing a group with them, or
 * their own (`group`), or only those they created (`own`). Every entry is the default (`all`) and is never stored.
 * It limits editing, deleting (the trash too) and publishing; viewing and creating stay as the collection allows.
 */
export type EntryLimit = 'group' | 'own'
/** A custom role's entry limits: per collection slug, `group` or `own`; a collection not listed is unlimited. */
export type EntryLimits = Record<string, EntryLimit>
/** The verbs an entry limit holds to the member's entries: editing, deleting and publishing (unpublishing). */
export const LIMITED_VERBS: ReadonlySet<string> = new Set(['update', 'delete', 'publish'])

/**
 * The action that lets a plugin role's holder give and take that plugin's roles on the Team screen (decision 0010
 * point 3, was a role's `manages`). Its grant always names the roles (`roles`); without them it gives nothing. Only a
 * plugin's team role holds it, and only for roles of the same plugin.
 */
export const TEAM_ROLES_GIVE = 'team.roles.give'

/**
 * One grant of a role (decision 0010 point 2): an action, narrowed by conditions. `fields` (a collection's actions
 * only): per top-level field, `read` or `hidden`; `entries` (a collection's update, delete and publish only): `own` or
 * `group`; `roles` (`team.roles.give` only): the roles, by key, it gives. A condition only narrows.
 */
export interface Grant {
  action: string
  fields?: Record<string, FieldRule>
  entries?: EntryLimit
  roles?: string[]
}

/**
 * Custom roles by key (decision 0010): each role's grants by action. Set from the database by the API, and by the admin
 * for the signed-in user's own role. Plugin roles (decision 0010 point 3) are custom roles of origin `plugin:<name>`.
 */
const customGrants = new Map<string, ReadonlyMap<string, Grant>>()
const customNames = new Map<string, string>()
/** Plugin roles: the plugin that declares each. */
const customPlugins = new Map<string, string>()

/** A custom role as the permission check keeps it; `plugin` for a plugin's role only. */
export interface KeptCustomRole {
  key: string
  name: string
  grants: Grant[]
  plugin?: string
}

/**
 * A custom role to keep (`setCustomRoles`): its grants, as stored; or, as a test or the SDK's testing entry describes
 * one, its actions with field rules and entry limits, made into grants as the Roles screen's are (`roleGrants`).
 */
export type CustomRoleToKeep = { key: string, name?: string, plugin?: string | null } & (
  | { grants: readonly Grant[] }
  | { actions: readonly string[], fieldRules?: FieldRules | null, entryLimits?: EntryLimits | null, gives?: readonly string[] }
)

/** Replaces the custom roles. Grants of actions that are not registered (a removed plugin) are simply never held. */
export function setCustomRoles(roles: readonly CustomRoleToKeep[]): void {
  customGrants.clear()
  customNames.clear()
  customPlugins.clear()
  for (const role of roles) {
    const grants = 'grants' in role ? role.grants : roleGrants(role)
    customGrants.set(role.key, new Map(grants.map(grant => [grant.action, grant])))
    customNames.set(role.key, role.name ?? role.key)
    if (role.plugin) customPlugins.set(role.key, role.plugin)
  }
}

/** A custom role as last set (`setCustomRoles`), or null when unknown. */
export function customRoleOf(key: string): KeptCustomRole | null {
  const grants = customGrants.get(key)
  if (!grants) return null
  const plugin = customPlugins.get(key)
  return { key, name: customNames.get(key) ?? key, grants: [...grants.values()], ...(plugin ? { plugin } : {}) }
}

/** The grants of the actor's custom role, when they are an editor with one. */
function customGrantsOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined): ReadonlyMap<string, Grant> | undefined {
  return actor?.customRole && actor.role === 'editor' ? customGrants.get(actor.customRole) : undefined
}

/** A role's grants on one collection (`collections.<slug>.<verb>`), each with its verb. */
function collectionGrants(grants: ReadonlyMap<string, Grant>, collection: string): [string, Grant][] {
  const prefix = `collections.${collection}.`
  return [...grants].filter(([action]) => action.startsWith(prefix)).map(([action, grant]) => [action.slice(prefix.length), grant])
}

const NO_FIELD_RULES: Readonly<Record<string, FieldRule>> = Object.freeze({})

/**
 * The fields of `collection` the actor may only read or may not see (decision 0010 point 18), by top-level field name:
 * the `fields` condition of their role's grants on the collection; a field not listed follows the collection's own
 * permission. Only an editor with a custom role has any, and every token of theirs (read, data, automation) the same,
 * since a token acts within its owner's role. Admins, editors with the defaults, AI team members, plugins, services
 * and core's own work have none.
 */
export function fieldRulesOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, collection: string): Readonly<Record<string, FieldRule>> {
  const grants = customGrantsOf(actor)
  if (!grants) return NO_FIELD_RULES
  return collectionGrants(grants, collection).find(([, grant]) => grant.fields)?.[1].fields ?? NO_FIELD_RULES
}

/**
 * How far the actor's changes to the entries of `collection` reach (decision 0010 point 19): the `entries` condition of
 * their role's update, delete or publish grant on it, `group`, `own`, or null for every entry. Only an editor with a
 * custom role has a limit, and every token of theirs the same, since a token acts within its owner's role. Admins,
 * editors with the defaults, AI team members, plugins, services and core's own work have none.
 */
export function entryLimitOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, collection: string): EntryLimit | null {
  const grants = customGrantsOf(actor)
  if (!grants) return null
  return collectionGrants(grants, collection).find(([verb, grant]) => LIMITED_VERBS.has(verb) && grant.entries)?.[1].entries ?? null
}

/**
 * The roles the actor may give and take on the Team screen through `team.roles.give` (decision 0010 point 3): those its
 * grant names, when `decide` allows the action (a person signed in, never a token); none otherwise.
 */
export function givableRolesOf(actor: DecidingActor | null | undefined): readonly string[] {
  if (!actor || !decide(actor, TEAM_ROLES_GIVE).allowed) return []
  return customGrantsOf(actor)?.get(TEAM_ROLES_GIVE)?.roles ?? []
}

/**
 * A role as the Roles screen shows and edits it (until it edits grants itself): the actions it holds, the field rules
 * and entry limits on its collections' grants, and the roles its `team.roles.give` names.
 */
export interface RoleView {
  actions: string[]
  fieldRules: FieldRules
  entryLimits: EntryLimits
  gives: string[]
}

const COLLECTION_VERB = /^collections\.([^.]+)\.([a-z]+)$/

/** A role's grants as the Roles screen shows them (`RoleView`); `team.roles.give` is not among its actions. */
export function roleView(grants: readonly Grant[]): RoleView {
  const view: RoleView = { actions: [], fieldRules: {}, entryLimits: {}, gives: [] }
  for (const grant of grants) {
    if (grant.action === TEAM_ROLES_GIVE) {
      view.gives = [...grant.roles ?? []]
      continue
    }
    view.actions.push(grant.action)
    const collection = COLLECTION_VERB.exec(grant.action)?.[1]
    if (!collection) continue
    if (grant.fields && Object.keys(grant.fields).length) view.fieldRules[collection] = { ...grant.fields }
    if (grant.entries) view.entryLimits[collection] = grant.entries
  }
  view.actions.sort()
  return view
}

/**
 * A role's grants from what the Roles screen sets (decision 0010 point 2): one grant per action; a collection's field
 * rules on each of its grants, its entry limit on its update, delete and publish grants; the roles it gives as one
 * `team.roles.give` grant. Rules and limits of a collection the role holds no action of are left out: they narrowed
 * nothing.
 */
export function roleGrants(view: { actions: readonly string[], fieldRules?: FieldRules | null, entryLimits?: EntryLimits | null, gives?: readonly string[] }): Grant[] {
  const grants: Grant[] = [...new Set(view.actions)].sort().map((action) => {
    const match = COLLECTION_VERB.exec(action)
    if (!match) return { action }
    const fields = view.fieldRules?.[match[1]!]
    const entries = LIMITED_VERBS.has(match[2]!) ? view.entryLimits?.[match[1]!] : undefined
    return { action, ...(fields && Object.keys(fields).length ? { fields: { ...fields } } : {}), ...(entries ? { entries } : {}) }
  })
  if (view.gives?.length) grants.push({ action: TEAM_ROLES_GIVE, roles: [...new Set(view.gives)] })
  return grants.sort((a, b) => (a.action < b.action ? -1 : a.action > b.action ? 1 : 0))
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

/** Each registered collection's top-level field names (`registerCollectionActions`), for checking field rules. */
const collectionFields = new Map<string, readonly string[]>()
/** Each registered collection's title field: its `titleField`, else its first text field, as the entries take it. */
const collectionTitles = new Map<string, string>()

/**
 * What is wrong with a custom role's field rules, or null: each names a registered collection and one of its top-level
 * fields, and never hides the collection's title field, which shows in pickers, the trash and the audit log (it may
 * be read only).
 */
export function fieldRuleProblem(rules: Readonly<FieldRules>): string | null {
  for (const [collection, fields] of Object.entries(rules)) {
    const known = collectionFields.get(collection)
    if (!known) return `"${collection}" is not a collection`
    const unknown = Object.keys(fields).filter(field => !known.includes(field))
    if (unknown.length) return `Not a field of ${collection}: ${unknown.join(', ')}`
    const title = collectionTitles.get(collection)
    if (title && fields[title] === 'hidden') return `"${title}" is the title field of ${collection}: it can be read only, not hidden`
  }
  return null
}

/** The registered collections that hold one entry (singletons): they have no entry limits. */
const singletonCollections = new Set<string>()

/** What is wrong with a custom role's entry limits, or null: each names a registered collection that is no singleton. */
export function entryLimitProblem(limits: Readonly<EntryLimits>): string | null {
  for (const collection of Object.keys(limits)) {
    if (!collectionFields.has(collection)) return `"${collection}" is not a collection`
    if (singletonCollections.has(collection)) return `"${collection}" is a single entry, which nobody owns: it has no limit`
  }
  return null
}

/** A collection's title field, as field rules see it (`registerCollectionActions`), or null when it has none. */
export function titleFieldOf(collection: string): string | null {
  return collectionTitles.get(collection) ?? null
}

const GRANT_WRITE_VERBS = new Set(['read', 'create', 'update', 'delete', 'publish'])

/** Collections whose entries are the site's pages (`linkable`), set with their actions: no data token may be granted them. */
const pageCollections = new Set<string>()

/** Whether a data token may be granted this collection (decision 0010: no pages). Its actions must exist too. */
export const isDataTokenCollection = (slug: string): boolean => !pageCollections.has(slug)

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
 * only a build token holds (`tokenOnly`: the delivery's build report); a data token its collections' actions (`dataTokenActions`, decision 0010); an automation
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

/** A data token's own actions from its collections (decision 0010): `read`, or every verb for `write`. */
export function dataTokenActions(grants: Readonly<Record<string, 'read' | 'write'>>): string[] {
  return Object.entries(grants).flatMap(([slug, access]) => (access === 'write' ? [...GRANT_WRITE_VERBS] : ['read']).map(verb => `collections.${slug}.${verb}`))
}

/** What `decide` reads of an actor: who it is and, for a token, what the token itself allows. */
export type DecidingActor = Pick<Actor, 'role' | 'readOnly' | 'customRole' | 'token' | 'plugin' | 'uses'> & { id?: string }

/** One entry an action is decided on (`canOnEntry`): its creator and groups, and the actor's own groups. */
export interface DecideTarget {
  entry: EntryOwnership
  groups: readonly string[]
}

/**
 * Why `decide` refused (decision 0010 point 7), checked in this order: the plugin or feature is switched off
 * (`switched-off`), a ceiling keeps the action from the actor (`ceiling`, with the class), the actor holds no grant of
 * it or it is unknown (`not-granted`), or a condition of the grant leaves this entry out (`condition`).
 */
export type Refusal = 'switched-off' | 'ceiling' | 'not-granted' | 'condition'

export type Decision = { allowed: true } | { allowed: false, reason: Refusal, class?: ActionClass }

const ALLOWED: Decision = { allowed: true }

/** The holders an actor counts as for the ceilings: one, and a token also as its member's role. */
export function holdersOf(actor: DecidingActor): Holder[] {
  if (actor.role === 'system' || actor.role === 'plugin' || actor.role === 'program') return [actor.role]
  const role: Holder = actor.role === 'admin' ? 'admin' : actor.role === 'ai' ? 'ai' : 'member'
  return actor.token ? ['token', role] : [role]
}

/**
 * Whether the actor's grants hold `action`: core's own work the modules' `system` grants and reading collections
 * (decision 0010 point 16); a plugin's actor its manifest's `uses` (decision 0011), reading only for its read models (decision 0012); a
 * program its declaration's `uses` (decision 0006 point 2); a token its own set (`TOKEN_PRESETS`; a token-only action
 * only that kind's, which nothing else ever holds) and then its member's role; a team member their role's: a custom
 * role's exactly (an unknown one none), else the built-in role's. Every principal but core's own work holds a step
 * (`ModulePermissions.steps`), whatever its token's own set: only the step's ceiling limits it.
 */
function holds(actor: DecidingActor, action: string): boolean {
  if (isStep(action)) return actor.role !== 'system'
  if (actor.role === 'system') {
    const collection = COLLECTION_ACTION.exec(action)
    return collection ? SYSTEM_COLLECTION_VERBS.has(collection[2]!) : systemGrants.has(action)
  }
  if (actor.role === 'plugin') {
    if (actor.readOnly && !action.endsWith('.read')) return false
    return !!actor.plugin && (pluginGrants.get(actor.plugin)?.has(action) ?? false)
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
 * and if not, why. Checked in order: switched off (a plugin or feature that is off, decision 0011), the ceiling of
 * each holder the actor counts as (`CEILINGS`: an admin's read token is a token, so never `in-person`), the grants
 * (`holds`; an unknown action is never held), then the grant's condition on the entry (an entry limit, decision 0010
 * point 19, for editing, deleting and publishing). Maintenance is checked per request, before any service.
 */
export function decide(actor: DecidingActor, action: string, target?: DecideTarget): Decision {
  assertModulesDeclared()
  if (!isAvailable(action)) return { allowed: false, reason: 'switched-off' }
  if (!registered.has(action) && !isStep(action)) return { allowed: false, reason: 'not-granted' }
  // The AI's MCP token is where an `aiDeletes` collection's delete is lifted (decision 0010 point 4).
  const overMcp = actor.token?.kind === 'mcp'
  for (const holder of holdersOf(actor)) {
    const refused = ceilingOf(holder, action, overMcp)
    if (refused) return { allowed: false, reason: 'ceiling', class: refused }
  }
  if (!holds(actor, action)) return { allowed: false, reason: 'not-granted' }
  if (target && !withinEntryLimit(entriesConditionOf(actor, action), actor.id ?? '', target.entry, target.groups)) {
    return { allowed: false, reason: 'condition' }
  }
  return ALLOWED
}

/**
 * The `entries` condition of the actor's grant of `action` (decision 0010 point 2): `own`, `group`, or null for every
 * entry. A collection's update, delete and publish take their collection's limit (`entryLimitOf`); a plugin's own
 * action the condition on its grant, which the plugin applies to its own tables (the SDK's `conditionsOf`).
 */
export function entriesConditionOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, action: string): EntryLimit | null {
  const collection = COLLECTION_ACTION.exec(action)
  if (collection) return LIMITED_VERBS.has(collection[2]!) ? entryLimitOf(actor, collection[1]!) : null
  return customGrantsOf(actor)?.get(action)?.entries ?? null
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
    if (actor.role === 'plugin') throw permissionRefused(action, `Plugin "${actor.plugin ?? ''}" may not perform "${action}": it is not in the manifest's uses`, { plugin: actor.plugin, reason })
    if (actor.role === 'system') throw permissionRefused(action, `Core's own work (${actor.name}) may not perform "${action}": it is not among the modules' system grants`, { reason })
    if (actor.role === 'program') throw permissionRefused(action, `Program "${actor.program ?? ''}" may not perform "${action}": it is not in its declaration's uses`, { reason })
    if (actor.token?.kind === 'automation') throw permissionRefused(action, `This automation token may not perform "${action}": it is not among its actions, or its owner may no longer do it`, { reason })
    throw permissionRefused(action, `Your role (${actor.customRole && actor.role === 'editor' ? actor.customRole : actor.role}) may not perform "${action}"`, { reason })
  }
}

/**
 * For services any signed-in user may call without an action of their own (their own account, the sidebar's plugin
 * list): UNAUTHORIZED for anonymous callers, FORBIDDEN for a plugin's own actor (decision 0011),
 * which is nobody signed in and holds only what its `uses` lists, for core's own work and for a program's token
 * (decision 0006 point 2). Narrows `actor` to non-null.
 */
export function assertSignedIn(actor: Actor | null | undefined): asserts actor is Actor {
  if (!actor) throw unauthorized()
  if (actor.role === 'plugin') throw forbidden(`Plugin "${actor.plugin ?? ''}" acts as itself, not as a signed-in user`)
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
  for (const role of ['admin', 'editor', 'ai', 'plugin', 'system', 'program'] as const) grants.set(role, new Set())
  declaredClasses.clear()
  steps.clear()
  coreActions.clear()
  systemGrants.clear()
  tokenOnly.clear()
  namespaceOwners.clear()
  registerKernelActions()
  for (const declaration of moduleDeclarations) applyModule(declaration)
  customGrants.clear()
  customNames.clear()
  customPlugins.clear()
  collectionFields.clear()
  singletonCollections.clear()
  collectionTitles.clear()
  collectionClasses.clear()
  aiDeletable.clear()
  pluginGrants.clear()
}

resetPermissions()

/**
 * Registers `collections.<slug>.<verb>` for every collection with its default grants (API at startup, admin
 * SPA at load). Admins get everything; a collection without `access` grants editors every verb; AI team members
 * get nothing here — their access goes through the collection's `ai` option and MCP (read and drafts only).
 */
export function registerCollectionActions(
  collections: readonly { slug: string, access?: Partial<Record<GrantableRole, readonly string[]>>, classes?: readonly ActionClass[], aiDeletes?: boolean, linkable?: boolean, singleton?: boolean, titleField?: string, fields?: readonly { name: string, kind: string }[] }[]
): void {
  for (const collection of collections) {
    const problem = collection.classes === undefined ? null : actionClassesProblem(`collections.${collection.slug}`, collection.classes)
    if (problem) throw new Error(problem)
  }
  // The site's pages (entries with an address of their own) are never a data token's (decision 0010).
  for (const collection of collections) {
    if (collection.classes?.length) collectionClasses.set(collection.slug, [...collection.classes])
    else collectionClasses.delete(collection.slug)
    if (collection.aiDeletes === true) aiDeletable.add(collection.slug)
    else aiDeletable.delete(collection.slug)
    if (collection.linkable) pageCollections.add(collection.slug)
    else pageCollections.delete(collection.slug)
    collectionFields.set(collection.slug, (collection.fields ?? []).map(field => field.name))
    if (collection.singleton) singletonCollections.add(collection.slug)
    else singletonCollections.delete(collection.slug)
    const title = collection.titleField ?? collection.fields?.find(field => field.kind === 'text')?.name
    if (title) collectionTitles.set(collection.slug, title)
    else collectionTitles.delete(collection.slug)
  }
  const verbs = ['read', 'create', 'update', 'publish', 'delete'] as const
  const actions: Record<string, readonly ActionClass[]> = {}
  const roleGrants: Partial<Record<GrantableRole, string[]>> = { editor: [], ai: [] }
  for (const collection of collections) {
    for (const verb of verbs) {
      const action = `collections.${collection.slug}.${verb}`
      actions[action] = classesOf(action)
    }
    const access = collection.access ?? { editor: verbs }
    for (const [role, granted] of Object.entries(access) as [GrantableRole, readonly string[]][]) {
      roleGrants[role]?.push(...granted.map(verb => `collections.${collection.slug}.${verb}`))
    }
  }
  // Collection actions are typed per instance through ActionRegistry (`kernel/actions.ts`).
  registerActions('collections', actions as never, roleGrants as never)
}
