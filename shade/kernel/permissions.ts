// Pure configuration: browser-safe imports only, so the admin SPA can use it (`useCan`)
// without pulling database code into the browser bundle.
import type { Actor, GrantableRole, Role } from './actor.ts'
import { CORE_ACTIONS, type Action, type CoreAction, type PluginActionName } from './actions.ts'
import { forbidden, permissionRefused, unauthorized } from './errors.ts'
import { isAvailable } from './plugins/switch.ts'

const read = ['content.read', 'media.read'] as const satisfies readonly CoreAction[]

/**
 * What each role may do with core actions. Deny by default: an action missing here is refused.
 * Modules extend this at runtime with `registerActions` (admin always gets every registered action).
 *
 * - admin: everything.
 * - editor: content, publishing, media and rebuilds. No user, token or settings management, no audit log. A plugin's
 *   own actions (a website's theme and redirects) are granted to editors by the plugin.
 * - ai: reads plus drafts. Never publishes, deletes, uploads or touches site configuration.
 *   `media.update` is further limited to alt text inside the media service.
 * - plugin: nothing. A plugin actor holds only what its manifest lists in `uses` (decision 0008, `setPluginGrants`).
 * - system: `SYSTEM_ACTIONS`, core's own work that no person started (decision 0006 point 14).
 * - program: nothing. A program's actor holds only what its approved declaration lists in `uses` (decision 0002 point 14).
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly CoreAction[]>> = {
  admin: CORE_ACTIONS,
  editor: [
    ...read,
    'media.upload',
    'media.update',
    'media.delete',
    'rebuild.read',
    'rebuild.trigger',
    'build.report',
    'releases.read',
    'releases.manage'
  ],
  ai: [
    ...read,
    'media.update'
  ],
  plugin: [],
  system: [],
  program: []
}

/**
 * What core's own background work may do (decision 0006 point 14), and nothing more: the `system` actor's actions, each with
 * the work that needs it. A new background job adds what it needs here, in the same pull request. Collections'
 * actions are granted by `SYSTEM_COLLECTION_VERBS`.
 * - `settings.read`, `settings.update`: retention's purge, kv's purge, notify's sending, email's retries.
 * - `errors.read`: the alert rules' checks (`checkAlerts`, `raiseAlert`).
 * - `plugins.read`: the plugins' health checks.
 * - `plugins.manage`: switching off an untrusted plugin the sandbox's watchdog stopped.
 * - `email.send`: core's own email.
 * - `content.read`, `media.read`: reading the site's public addresses and their titles.
 */
export const SYSTEM_ACTIONS = [
  'content.read',
  'media.read',
  'settings.read',
  'settings.update',
  'errors.read',
  'plugins.read',
  'plugins.manage',
  'email.send'
] as const satisfies readonly CoreAction[]

/** The verbs the system holds on every collection (decision 0006 point 14): reading the site's public addresses. */
const SYSTEM_COLLECTION_VERBS = new Set(['read'])

/**
 * What a plugin can never be granted in `uses` (decision 0008), whatever its manifest says: what stays with admins
 * (settings, personal records) and what MCP never reaches either (`MCP_FORBIDDEN_ACTIONS`: releases, rebuilds,
 * deleting media). Of MCP's list only `PLUGIN_GRANTABLE_MCP_FORBIDDEN` may be granted: uploading media, with consent
 * words of its own (`plugins/loader.test.ts` checks the rest of MCP's
 * list stays inside this one). Actions starting with one of `PLUGIN_FORBIDDEN_PREFIXES` are refused too.
 */
export const PLUGIN_FORBIDDEN_ACTIONS: readonly CoreAction[] = [
  'email.send',
  'backups.download',
  'instance.export',
  'instance.import',
  'settings.read',
  'settings.update',
  'private.read',
  'users.roles',
  'media.delete',
  'releases.read',
  'releases.manage',
  'rebuild.read',
  'rebuild.trigger',
  'build.report'
]

/**
 * What MCP never reaches but a plugin's own actor may be granted, each with consent words of its own (decision 0008):
 * uploading media. Publishing and deleting entries (`collections.<slug>.publish`, `.delete`),
 * which MCP never reaches either, are granted like every collection's action.
 */
export const PLUGIN_GRANTABLE_MCP_FORBIDDEN: readonly string[] = ['media.upload', 'rebuild.request']

/**
 * Namespaces a plugin can never be granted anything of: the team, users and roles, tokens, the audit and error logs, plugins,
 * services (decision 0002 point 14: the same holds for a program's `uses`), and the forms collection, whose actions reach the visitors' form submissions (names, addresses, messages: personal
 * data, otherwise behind `private.read`) and where a form's notifications go.
 */
export const PLUGIN_FORBIDDEN_PREFIXES: readonly string[] = ['team.', 'roles.', 'tokens.', 'audit.', 'errors.', 'plugins.', 'features.', 'maintenance.', 'programs.', 'collections.forms.']

/**
 * Actions that stay with admins (decision 0006): never part of a custom role. `can()` refuses them to an editor with a
 * custom role whatever the stored role lists (a role saved before an action became admin-only keeps it in its row),
 * and the role service refuses them when a role is written. `email.send` is held by core's own work and admins only.
 */
export const ADMIN_ONLY_ACTIONS: readonly CoreAction[] = ['settings.update', 'private.read', 'users.roles', 'backups.download', 'instance.export', 'instance.import', 'email.send']

/** Namespaces that stay with admins whole: the team, roles, tokens, the audit and error logs, plugins, features, maintenance and services. */
export const ADMIN_ONLY_PREFIXES: readonly string[] = ['team.', 'tokens.', 'audit.', 'errors.', 'plugins.', 'features.', 'maintenance.', 'programs.', 'roles.']

/** True for an action that stays with admins: `ADMIN_ONLY_ACTIONS` and `ADMIN_ONLY_PREFIXES`. */
export function isAdminOnly(action: string): boolean {
  return (ADMIN_ONLY_ACTIONS as readonly string[]).includes(action) || ADMIN_ONLY_PREFIXES.some(prefix => action.startsWith(prefix))
}

/** True for an action no plugin may hold (decision 0008): `PLUGIN_FORBIDDEN_ACTIONS` and their prefixes. */
export function isForbiddenToPlugins(action: string): boolean {
  return (PLUGIN_FORBIDDEN_ACTIONS as readonly string[]).includes(action) || PLUGIN_FORBIDDEN_PREFIXES.some(prefix => action.startsWith(prefix))
}

/**
 * What an automation token can never be given (decision 0006 point 12), whatever its owner may do: managing the team
 * and its roles, tokens and services (each of which hands out rights or keys), giving users their roles, and the
 * security alert rules that would show a token misused. A person's own account (password, two-factor, passkeys,
 * sessions, email) has no action: those routes never take a token (`withSession`, apps/api), and their services refuse
 * one (`assertInPerson`). Steps that need the password again run on a session only, so a token never reaches them.
 */
export const AUTOMATION_FORBIDDEN_PREFIXES: readonly string[] = ['team.', 'tokens.', 'programs.', 'maintenance.']
export const AUTOMATION_FORBIDDEN_ACTIONS: readonly CoreAction[] = ['users.roles', 'errors.manage', 'backups.download', 'audit.export', 'instance.export', 'instance.import']

/** True for an action no automation token may hold (decision 0006 point 12). */
export function isForbiddenToAutomation(action: string): boolean {
  return (AUTOMATION_FORBIDDEN_ACTIONS as readonly string[]).includes(action) || AUTOMATION_FORBIDDEN_PREFIXES.some(prefix => action.startsWith(prefix))
}

const COLLECTION_ACTION = /^collections\.[a-z][a-z0-9-]*\.(?:read|create|update|publish|delete)$/

/**
 * What is wrong with an action a plugin lists in `uses` (decision 0008), or null: it must be a core action, a
 * collection's (`collections.<slug>.<verb>`) or one of the plugin's own, and never one that stays with admins
 * (`isForbiddenToPlugins`). Whether a collection's action exists is only known once the catalog is registered
 * (`setPluginGrants` refuses an unknown one then).
 */
export function pluginUseProblem(plugin: string, action: string): string | null {
  if (typeof action !== 'string' || !action) return 'uses must list action names'
  if (isForbiddenToPlugins(action)) return `"${action}" can never be granted to a plugin`
  if ((CORE_ACTIONS as readonly string[]).includes(action) || COLLECTION_ACTION.test(action) || action.startsWith(`${plugin}.`)) return null
  return `"${action}" in uses is not a core action, a collection's or one of the plugin's own`
}

/** Every known action (core + registered module actions). */
const registered = new Set<string>(CORE_ACTIONS)
/** Effective grants per role. */
const grants = new Map<Role, Set<string>>(
  Object.entries(ROLE_PERMISSIONS).map(([role, actions]) => [role as Role, new Set<string>(actions)])
)

/**
 * What each plugin's actor may do (decision 0008): exactly its manifest's `uses`, set by the plugin loader. A grant
 * stays while its action is unregistered (the content model registering again); `can` refuses the action until then.
 */
const pluginGrants = new Map<string, Set<string>>()

/**
 * Gives a plugin's actor exactly these actions (decision 0008), replacing what it had. Throws for an action that is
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

/**
 * Registers a plugin's actions and default role grants. Called by the plugin loader at startup,
 * in SHADE (server and — for `useCan` — the client, from the same module manifests).
 * - Every action must be namespaced `<pluginName>.…` and not registered yet (throws otherwise).
 * - admin is granted every registered action automatically; `grants.admin` is ignored.
 * - Granting a module action to `ai` is the module author's explicit decision (MCP exposure is separate).
 * - Nothing can be granted to `plugin` this way: a plugin actor holds only its own plugin's `uses` (decision 0008).
 */
export function registerActions<N extends string>(
  pluginName: N,
  actions: readonly NoInfer<Extract<Action, PluginActionName<N>>>[],
  roleGrants: Partial<Record<GrantableRole, readonly NoInfer<Extract<Action, PluginActionName<N>>>[]>> = {}
): void {
  for (const action of actions) {
    if (!action.startsWith(`${pluginName}.`)) throw new Error(`Action "${action}" must start with "${pluginName}."`)
    if (registered.has(action)) throw new Error(`Action "${action}" is already registered`)
  }
  for (const role of Object.keys(roleGrants)) {
    if (role !== 'admin' && (role === 'plugin' || role === 'system' || role === 'program' || !grants.has(role as Role))) throw new Error(`Cannot grant actions to the ${role} role`)
  }
  for (const action of actions) {
    registered.add(action)
    grants.get('admin')!.add(action)
  }
  for (const [role, list] of Object.entries(roleGrants) as [Role, readonly string[]][]) {
    if (role === 'admin') continue
    for (const action of list) {
      if (!registered.has(action)) throw new Error(`Cannot grant unregistered action "${action}"`)
      grants.get(role)!.add(action)
    }
  }
}

/** Forgets actions a plugin registered, and their grants (the plugin loader, before the catalog loads again). */
export function unregisterActions(actions: readonly string[]): void {
  for (const action of actions) {
    registered.delete(action)
    for (const granted of grants.values()) granted.delete(action)
  }
}

/** Every registered action (core first, then modules in registration order). */
export function listActions(): string[] {
  return [...registered]
}

/**
 * Custom roles by key (decision 0006): the actions each allows. Set from the database by the API, and by the admin
 * for the signed-in user's own role.
 */
const customGrants = new Map<string, Set<string>>()
const customNames = new Map<string, string>()
/** Plugin roles: the plugin that declares each, and the roles whose members its holders may manage. */
const customPlugins = new Map<string, { plugin: string, manages: string[] }>()

/** A custom role as the permission check keeps it; `plugin` and `manages` for a plugin's role only. */
export interface KeptCustomRole {
  key: string
  name: string
  actions: string[]
  plugin?: string
  manages?: string[]
  /** Its field rules (decision 0006 point 16), only when it has some. */
  fieldRules?: FieldRules
  /** Its entry limits (decision 0006 point 17), only when it has some. */
  entryLimits?: EntryLimits
}

/**
 * What a team member may do with one field of a collection's entries (decision 0006 point 16): change it (`edit`), only
 * see it (`read`) or not see it at all (`hidden`). Set per top-level field; the fields inside a group, repeater or blocks
 * field follow it.
 */
export type FieldAccess = 'edit' | 'read' | 'hidden'
/** A field rule as kept: `edit` is the collection's own permission, so it is never stored. */
export type FieldRule = Exclude<FieldAccess, 'edit'>
/** A custom role's field rules: per collection slug, its top-level fields that are read only or hidden. */
export type FieldRules = Record<string, Record<string, FieldRule>>

const customFieldRules = new Map<string, FieldRules>()

/**
 * Which entries of a collection a team member may change (decision 0006 point 17): those sharing a group with them, or
 * their own (`group`), or only those they created (`own`). Every entry is the default (`all`) and is never stored.
 * It limits editing, deleting (the trash too) and publishing; viewing and creating stay as the collection allows.
 */
export type EntryLimit = 'group' | 'own'
/** A custom role's entry limits: per collection slug, `group` or `own`; a collection not listed is unlimited. */
export type EntryLimits = Record<string, EntryLimit>
/** The verbs an entry limit holds to the member's entries: editing, deleting and publishing (unpublishing, scheduling). */
export const LIMITED_VERBS: ReadonlySet<string> = new Set(['update', 'delete', 'publish'])

const customEntryLimits = new Map<string, EntryLimits>()

/** Replaces the custom roles. Actions that are not registered (a removed plugin) are simply never granted. */
export function setCustomRoles(roles: readonly { key: string, name?: string, actions: readonly string[], plugin?: string | null, manages?: readonly string[], fieldRules?: FieldRules | null, entryLimits?: EntryLimits | null }[]): void {
  customGrants.clear()
  customNames.clear()
  customPlugins.clear()
  customFieldRules.clear()
  customEntryLimits.clear()
  for (const role of roles) {
    customGrants.set(role.key, new Set(role.actions))
    customNames.set(role.key, role.name ?? role.key)
    if (role.plugin) customPlugins.set(role.key, { plugin: role.plugin, manages: [...role.manages ?? []] })
    if (role.fieldRules && Object.keys(role.fieldRules).length) customFieldRules.set(role.key, role.fieldRules)
    if (role.entryLimits && Object.keys(role.entryLimits).length) customEntryLimits.set(role.key, role.entryLimits)
  }
}

/** A custom role as last set (`setCustomRoles`), or null when unknown. */
export function customRoleOf(key: string): KeptCustomRole | null {
  const actions = customGrants.get(key)
  if (!actions) return null
  const plugin = customPlugins.get(key)
  const fieldRules = customFieldRules.get(key)
  const entryLimits = customEntryLimits.get(key)
  return { key, name: customNames.get(key) ?? key, actions: [...actions], ...(plugin ? { plugin: plugin.plugin, manages: [...plugin.manages] } : {}), ...(fieldRules ? { fieldRules } : {}), ...(entryLimits ? { entryLimits } : {}) }
}

const NO_FIELD_RULES: Readonly<Record<string, FieldRule>> = Object.freeze({})

/**
 * The fields of `collection` the actor may only read or may not see (decision 0006 point 16), by top-level field name;
 * a field not listed follows the collection's own permission. Only an editor with a custom role has any, and every token
 * of theirs (read, data, automation) the same, since a token acts within its owner's role. Admins, editors with the
 * defaults, AI team members, plugins, services and core's own work have none.
 */
export function fieldRulesOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, collection: string): Readonly<Record<string, FieldRule>> {
  if (!actor?.customRole || actor.role !== 'editor') return NO_FIELD_RULES
  return customFieldRules.get(actor.customRole)?.[collection] ?? NO_FIELD_RULES
}

/**
 * How far the actor's changes to the entries of `collection` reach (decision 0006 point 17): `group`, `own`, or null
 * for every entry. Only an editor with a custom role has a limit, and every token of theirs the same, since a token acts
 * within its owner's role. Admins, editors with the defaults, AI team members, plugins, services and core's own work have
 * none.
 */
export function entryLimitOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, collection: string): EntryLimit | null {
  if (!actor?.customRole || actor.role !== 'editor') return null
  return customEntryLimits.get(actor.customRole)?.[collection] ?? null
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
 * `can` for one entry (decision 0006 point 17): the action, and for editing, deleting or publishing a collection's entry
 * also the actor's entry limit on that collection, given the entry's creator and groups and the actor's own groups.
 */
export function canOnEntry(actor: Pick<Actor, 'id' | 'role' | 'readOnly' | 'build' | 'customRole' | 'grants' | 'plugin' | 'uses' | 'automation'> | null | undefined, action: Action, entry: EntryOwnership, actorGroups: readonly string[]): boolean {
  if (!actor || !can(actor, action)) return false
  const match = /^collections.([^.]+).([a-z]+)$/.exec(action)
  if (!match || !LIMITED_VERBS.has(match[2]!)) return true
  return withinEntryLimit(entryLimitOf(actor, match[1]!), actor.id, entry, actorGroups)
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

/** Whether a data token may be granted this collection (decision 0006: no pages). Its actions must exist too. */
export const isDataTokenCollection = (slug: string): boolean => !pageCollections.has(slug)

/** Whether a data token's grants allow `collections.<slug>.<verb>`; nothing else is allowed. */
function grantAllows(grants: Readonly<Record<string, 'read' | 'write'>>, action: string): boolean {
  const match = /^collections\.([^.]+)\.([a-z]+)$/.exec(action)
  const access = match ? grants[match[1]!] : undefined
  if (!access) return false
  return access === 'write' ? GRANT_WRITE_VERBS.has(match![2]!) : match![2] === 'read'
}

/**
 * True when `actor` may perform `action`. Anonymous (`null`) actors, unregistered actions and actions of plugins
 * that are off (decision 0007): false. A read token's actor (`readOnly`) gets only the `….read` actions of its
 * owner's role, so an admin's read token is not an admin on plugin token routes. A build token (`build`) also gets
 * `build.report`, which nothing else ever gets — not a read token, not a signed-in user. A plugin actor (decision
 * 0008) gets exactly its plugin's `uses`, and never an action that stays with admins; a program's actor (decision 0002 point 14)
 * exactly its declaration's `uses`, under the same rule. An automation token (decision 0006 point 12) gets what its
 * owner's role allows **and** its own actions, never one that stays with people.
 */
export function can(actor: Pick<Actor, 'role' | 'readOnly' | 'build' | 'customRole' | 'grants' | 'plugin' | 'uses' | 'automation'> | null | undefined, action: Action): boolean {
  if (!actor || !isAvailable(action)) return false
  // Core's own work (decision 0006 point 14): exactly SYSTEM_ACTIONS and reading collections.
  if (actor.role === 'system') {
    if (!registered.has(action)) return false
    const collection = /^collections\.[^.]+\.([a-z]+)$/.exec(action)
    return collection ? SYSTEM_COLLECTION_VERBS.has(collection[1]!) : (SYSTEM_ACTIONS as readonly string[]).includes(action)
  }
  if (actor.role === 'plugin') {
    // A plugin's read models act as the plugin, reading only (decision 0013).
    if (actor.readOnly && !action.endsWith('.read')) return false
    return !!actor.plugin && registered.has(action) && !isForbiddenToPlugins(action) && (pluginGrants.get(actor.plugin)?.has(action) ?? false)
  }
  // A program's token (decision 0002 point 14): exactly what its approved declaration uses, never what stays with admins.
  if (actor.role === 'program') return registered.has(action) && !isForbiddenToPlugins(action) && (actor.uses?.includes(action) ?? false)
  // An automation token (decision 0006 point 12): only its own actions, then still within its owner's role.
  if (actor.automation && (isForbiddenToAutomation(action) || !actor.automation.includes(action))) return false
  if (action === 'build.report' ? !actor.build : actor.readOnly && !action.endsWith('.read')) return false
  // A data token (decision 0006): only its collections, `read` or `write`, and still within its owner's role.
  if (actor.grants && !grantAllows(actor.grants, action)) return false
  // An editor with a custom role has exactly its actions (decision 0006), never one that stays with admins; an unknown
  // role grants nothing.
  if (actor.customRole && actor.role === 'editor') return registered.has(action) && !isAdminOnly(action) && (customGrants.get(actor.customRole)?.has(action) ?? false)
  return grants.get(actor.role)?.has(action) ?? false
}

/**
 * Throws UNAUTHORIZED for anonymous callers and FORBIDDEN when the role lacks `action` (a `permissionRefused`, which
 * the API counts per actor, decision 0019). The first line of every core service. Narrows `actor` to non-null.
 */
export function assertCan(actor: Actor | null | undefined, action: Action): asserts actor is Actor {
  if (!actor) throw unauthorized()
  if (!can(actor, action)) {
    if (actor.role === 'plugin') throw permissionRefused(action, `Plugin "${actor.plugin ?? ''}" may not perform "${action}": it is not in the manifest's uses`, actor.plugin)
    if (actor.role === 'system') throw permissionRefused(action, `Core's own work (${actor.name}) may not perform "${action}": it is not in SYSTEM_ACTIONS`)
    if (actor.role === 'program') throw permissionRefused(action, `Program "${actor.program ?? ''}" may not perform "${action}": it is not in its declaration's uses`)
    if (actor.automation) throw permissionRefused(action, `This automation token may not perform "${action}": it is not among its actions, or its owner may no longer do it`)
    throw permissionRefused(action, `Your role (${actor.customRole && actor.role === 'editor' ? actor.customRole : actor.role}) may not perform "${action}"`)
  }
}

/**
 * For services any signed-in user may call without an action of their own (their own account, the sidebar's plugin
 * list, the review queue): UNAUTHORIZED for anonymous callers, FORBIDDEN for a plugin's own actor (decision 0008),
 * which is nobody signed in and holds only what its `uses` lists, for core's own work and for a program's token
 * (decision 0002 point 14). Narrows `actor` to non-null.
 */
export function assertSignedIn(actor: Actor | null | undefined): asserts actor is Actor {
  if (!actor) throw unauthorized()
  if (actor.role === 'plugin') throw forbidden(`Plugin "${actor.plugin ?? ''}" acts as itself, not as a signed-in user`)
  if (actor.role === 'system') throw forbidden({ key: 'common.errors.systemNotUser' }, 'Core\'s own work is not a signed-in user')
  if (actor.role === 'program') throw forbidden({ key: 'common.errors.programNotUser' }, 'A program acts as itself, not as a signed-in user')
}

/**
 * For what a person does on their own account (password, two-factor, email, name, language) and for signing in again:
 * `assertSignedIn`, and FORBIDDEN for an automation token (decision 0006 point 12), which acts for its owner but is
 * never them. Narrows `actor` to non-null.
 */
export function assertInPerson(actor: Actor | null | undefined): asserts actor is Actor {
  assertSignedIn(actor)
  if (actor.automation) throw forbidden({ key: 'common.errors.automationNotOwnAccount' }, 'An automation token never acts on its owner\'s own account')
}

/** Test helper: restores the core-only permission state. */
export function resetPermissions(): void {
  registered.clear()
  for (const action of CORE_ACTIONS) registered.add(action)
  for (const [role, actions] of Object.entries(ROLE_PERMISSIONS)) grants.set(role as Role, new Set(actions))
  customGrants.clear()
  customNames.clear()
  customPlugins.clear()
  customFieldRules.clear()
  customEntryLimits.clear()
  collectionFields.clear()
  singletonCollections.clear()
  collectionTitles.clear()
  pluginGrants.clear()
}

/**
 * Registers `collections.<slug>.<verb>` for every collection with its default grants (API at startup, admin
 * SPA at load). Admins get everything; a collection without `access` grants editors every verb; AI team members
 * get nothing here — their access goes through the collection's `ai` option and MCP (read and drafts only).
 */
export function registerCollectionActions(
  collections: readonly { slug: string, access?: Partial<Record<GrantableRole, readonly string[]>>, linkable?: boolean, singleton?: boolean, titleField?: string, fields?: readonly { name: string, kind: string }[] }[]
): void {
  // The site's pages (entries with an address of their own) are never a data token's (decision 0006).
  for (const collection of collections) {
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
  const actions: string[] = []
  const roleGrants: Partial<Record<GrantableRole, string[]>> = { editor: [], ai: [] }
  for (const collection of collections) {
    const own = verbs.map(verb => `collections.${collection.slug}.${verb}`)
    actions.push(...own)
    const access = collection.access ?? { editor: verbs }
    for (const [role, granted] of Object.entries(access) as [GrantableRole, readonly string[]][]) {
      roleGrants[role]?.push(...granted.map(verb => `collections.${collection.slug}.${verb}`))
    }
  }
  // Collection actions are typed per instance through ActionRegistry (`kernel/actions.ts`).
  registerActions('collections', actions as never[], roleGrants as never)
}
