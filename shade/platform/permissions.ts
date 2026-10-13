// Pure configuration: imports only @shadecms/schema so the admin SPA can use it (`useCan`)
// without pulling database code into the browser bundle.
import type { Actor, Role } from '../features/users/shared/auth'
import { CORE_ACTIONS, type Action, type CoreAction, type PluginActionName } from './actions'
import { forbidden, unauthorized } from './errors'
import { isAvailable } from './plugins/switch'

const read = ['pages.read', 'media.read', 'theme.read'] as const satisfies readonly CoreAction[]

/**
 * What each role may do with core actions. Deny by default: an action missing here is refused.
 * Modules extend this at runtime with `registerActions` (admin always gets every registered action).
 *
 * - admin: everything.
 * - editor: content, publishing, media and deploys. No user, token, settings or theme management, no audit log.
 *   The layout (navigation, footer) is edited through `collections.navigation.*` / `collections.footer.*`.
 * - ai: reads plus drafts. Never publishes, deletes, uploads or touches site configuration.
 *   `media.update` is further limited to alt text inside the media service.
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly CoreAction[]>> = {
  admin: CORE_ACTIONS,
  editor: [
    ...read,
    'pages.create',
    'pages.update',
    'pages.publish',
    'pages.delete',
    'media.upload',
    'media.update',
    'media.delete',
    'deploy.read',
    'deploy.trigger',
    'redirects.read',
    'redirects.manage'
  ],
  ai: [
    ...read,
    'pages.create',
    'pages.update',
    'media.update'
  ]
}

/** Every known action (core + registered module actions). */
const registered = new Set<string>(CORE_ACTIONS)
/** Effective grants per role. */
const grants = new Map<Role, Set<string>>(
  Object.entries(ROLE_PERMISSIONS).map(([role, actions]) => [role as Role, new Set<string>(actions)])
)

/**
 * Registers a module's actions and default role grants. Called by the module loader at startup,
 * in the CMS (server and — for `useCan` — the client, from the same module manifests).
 * - Every action must be namespaced `<pluginName>.…` and not registered yet (throws otherwise).
 * - admin is granted every registered action automatically; `grants.admin` is ignored.
 * - Granting a module action to `ai` is the module author's explicit decision (MCP exposure is separate).
 */
export function registerActions<N extends string>(
  pluginName: N,
  actions: readonly NoInfer<Extract<Action, PluginActionName<N>>>[],
  roleGrants: Partial<Record<Exclude<Role, 'admin'>, readonly NoInfer<Extract<Action, PluginActionName<N>>>[]>> = {}
): void {
  for (const action of actions) {
    if (!action.startsWith(`${pluginName}.`)) throw new Error(`Action "${action}" must start with "${pluginName}."`)
    if (registered.has(action)) throw new Error(`Action "${action}" is already registered`)
  }
  for (const action of actions) {
    registered.add(action)
    grants.get('admin')!.add(action)
  }
  for (const [role, list] of Object.entries(roleGrants) as [Role, readonly string[]][]) {
    for (const action of list) {
      if (!registered.has(action)) throw new Error(`Cannot grant unregistered action "${action}"`)
      grants.get(role)!.add(action)
    }
  }
}

/** Every registered action (core first, then modules in registration order). */
export function listActions(): string[] {
  return [...registered]
}

/**
 * True when `actor` may perform `action`. Anonymous (`null`) actors, unregistered actions and actions of plugins
 * that are off (decision 0011): false. A read token's actor (`readOnly`) gets only the `….read` actions of its
 * owner's role, so an admin's read token is not an admin on plugin token routes.
 */
export function can(actor: Pick<Actor, 'role' | 'readOnly'> | null | undefined, action: Action): boolean {
  if (!actor || !isAvailable(action)) return false
  if (actor.readOnly && !action.endsWith('.read')) return false
  return grants.get(actor.role)?.has(action) ?? false
}

/**
 * Throws UNAUTHORIZED for anonymous callers and FORBIDDEN when the role lacks `action`.
 * The first line of every core service. Narrows `actor` to non-null.
 */
export function assertCan(actor: Actor | null | undefined, action: Action): asserts actor is Actor {
  if (!actor) throw unauthorized()
  if (!can(actor, action)) throw forbidden(`Your role (${actor.role}) may not perform "${action}"`)
}

/** Test helper: restores the core-only permission state. */
export function resetPermissions(): void {
  registered.clear()
  for (const action of CORE_ACTIONS) registered.add(action)
  for (const [role, actions] of Object.entries(ROLE_PERMISSIONS)) grants.set(role as Role, new Set(actions))
}

/**
 * Registers `collections.<slug>.<verb>` for every collection with its default grants (API at startup, admin
 * SPA at load). Admins get everything; a collection without `access` grants editors every verb; ai users
 * get nothing here — their access goes through the collection's `ai` option and MCP (read and drafts only).
 */
export function registerCollectionActions(
  collections: readonly { slug: string, access?: Partial<Record<Exclude<Role, 'admin'>, readonly string[]>> }[]
): void {
  const verbs = ['read', 'create', 'update', 'publish', 'delete'] as const
  const actions: string[] = []
  const roleGrants: Partial<Record<Exclude<Role, 'admin'>, string[]>> = { editor: [], ai: [] }
  for (const collection of collections) {
    const own = verbs.map(verb => `collections.${collection.slug}.${verb}`)
    actions.push(...own)
    const access = collection.access ?? { editor: verbs }
    for (const [role, granted] of Object.entries(access) as [Exclude<Role, 'admin'>, readonly string[]][]) {
      roleGrants[role]?.push(...granted.map(verb => `collections.${collection.slug}.${verb}`))
    }
  }
  // Collection actions are typed per instance through ActionRegistry (see @shadecms/config/collections).
  registerActions('collections', actions as never[], roleGrants as never)
}
