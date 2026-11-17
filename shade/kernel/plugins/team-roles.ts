/*
 * Plugin roles: the team roles a plugin declares in `permissions.roles`, kept by the team part as custom roles of that
 * plugin (`custom_roles.plugin`). Browser-safe, no imports beyond the names: a manifest is read here before it is
 * checked, so everything takes malformed input without throwing and finds only a role's own entries.
 *
 * A role names only the plugin's own actions and the plugin's own roles: a core action, another plugin's action or
 * another plugin's role is refused at load. The one core grant a role may hold is `team.roles.give` (decision 0050
 * point 3, was `manages`), naming the plugin's own roles: core's team services read it (a holder may manage the members
 * of those roles, from the Team screen); the plugin's own actor never holds it.
 */
import { pluginKey } from './names.ts'

/**
 * The grant that lets a role's holders invite, create, remove and move the members of the plugin's roles it names
 * (decision 0050 point 3): `{ action: 'team.roles.give', roles: ['shop-manager', 'stock-clerk'] }`, by their short
 * names, in a role's `required`.
 */
export interface TeamRolesGiveGrant {
  action: 'team.roles.give'
  roles: readonly string[]
}

/**
 * A team role as a plugin declares it, by a short name (`shop-manager`):
 * - `label` and `description`: what the Roles screen shows (translation keys of the plugin's admin texts, or text);
 * - `required`: the plugin's actions the role always holds, which an admin can't remove, and the grant
 *   `team.roles.give` with the plugin's roles a holder gives and takes (`TeamRolesGiveGrant`);
 * - `actions`: the plugin's actions it holds by default beyond those, which an admin may change;
 * - `manages`: the roles a holder gives and takes, as before 0.1.0: read as `team.roles.give` until then.
 */
export interface PluginTeamRole<A extends string = string> {
  label: string
  description?: string
  required?: readonly (A | TeamRolesGiveGrant)[]
  actions?: readonly A[]
  /** @deprecated Use `{ action: 'team.roles.give', roles }` in `required`; read until 0.1.0. */
  manages?: readonly string[]
}

/** A plugin's team role as core keeps it: the actions it holds, always and by default, and the roles it gives. */
export interface DeclaredTeamRole {
  label: string
  description?: string
  required: string[]
  actions: string[]
  /** The plugin's roles, by short name, its `team.roles.give` names (or `manages`). */
  gives: string[]
}

/** The keys a role may have; any other is refused, never ignored. */
export const TEAM_ROLE_KEYS: readonly string[] = ['label', 'description', 'required', 'actions', 'manages']

const TEAM_ROLES_GIVE = 'team.roles.give'

/** How much a manifest may declare. */
export const TEAM_ROLE_LIMITS = { roles: 50, labelLength: 120, descriptionLength: 300 } as const

const SHORT_KEY = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** The key a plugin's role is stored and given under: `<plugin>.<role>` (`commerce.shop-manager`). */
export const teamRoleKey = (plugin: string, role: string): string => pluginKey(plugin, role)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const own = (record: Record<string, unknown>, key: string): unknown => (Object.hasOwn(record, key) ? record[key] : undefined)

/** A role's list (`actions`, `manages`) as strings, or null when it is not a list of strings. */
function listOf(value: unknown): string[] | null {
  if (value === undefined) return []
  return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : null
}

/**
 * A role's `required` split into its actions and the roles its `team.roles.give` grant names, or null when it is not a
 * list of action names with at most one such grant.
 */
function requiredOf(value: unknown): { actions: string[], gives: string[] | null } | null {
  if (value === undefined) return { actions: [], gives: null }
  if (!Array.isArray(value)) return null
  const actions: string[] = []
  let gives: string[] | null = null
  for (const item of value) {
    if (typeof item === 'string') actions.push(item)
    else if (isRecord(item) && item.action === TEAM_ROLES_GIVE && Object.keys(item).every(key => key === 'action' || key === 'roles') && gives === null) {
      const roles = listOf(item.roles)
      if (!roles || item.roles === undefined) return null
      gives = roles
    } else return null
  }
  return { actions, gives }
}

/** The roles a role gives: its `team.roles.give` grant's, else its `manages` (before 0.1.0); empty when it gives none. */
function givesOf(role: Record<string, unknown>): string[] {
  return requiredOf(own(role, 'required'))?.gives ?? listOf(own(role, 'manages')) ?? []
}

/**
 * What is wrong with a plugin's `permissions.roles`: each role by a short name, with a label, and naming only the plugin's
 * own actions (`actions`, the plugin's `permissions.actions`) and its own roles. Empty when it has none.
 */
export function teamRoleProblems(plugin: string, roles: unknown, actions: ReadonlySet<string>): string[] {
  if (roles === undefined) return []
  if (!isRecord(roles)) return ['permissions.roles must be an object of roles by their short name']
  const names = Object.keys(roles)
  if (names.length > TEAM_ROLE_LIMITS.roles) return [`permissions.roles may declare at most ${TEAM_ROLE_LIMITS.roles} roles`]
  const problems: string[] = []
  for (const name of names) {
    const where = `permissions.roles "${name}"`
    if (!SHORT_KEY.test(name) || name.length > 40) problems.push(`${where} must be a short key (lowercase letters, digits and dashes), without the plugin's name`)
    const role = roles[name]
    if (!isRecord(role)) {
      problems.push(`${where} must be { label, description?, required?, actions?, manages? }`)
      continue
    }
    for (const key of Object.keys(role)) if (!TEAM_ROLE_KEYS.includes(key)) problems.push(`${where}: "${key}" is not a part of a role (${TEAM_ROLE_KEYS.join(', ')})`)
    const label = own(role, 'label')
    if (typeof label !== 'string' || !label.trim() || label.length > TEAM_ROLE_LIMITS.labelLength) problems.push(`${where} needs a label of 1 to ${TEAM_ROLE_LIMITS.labelLength} characters`)
    const description = own(role, 'description')
    if (description !== undefined && (typeof description !== 'string' || description.length > TEAM_ROLE_LIMITS.descriptionLength)) problems.push(`${where}: description must be text of at most ${TEAM_ROLE_LIMITS.descriptionLength} characters`)
    const required = requiredOf(own(role, 'required'))
    const defaults = listOf(own(role, 'actions'))
    if (!required) problems.push(`${where}: required must be a list of the plugin's actions, with at most one { action: 'team.roles.give', roles: [...] }`)
    if (!defaults) problems.push(`${where}: actions must be a list of the plugin's actions`)
    for (const [part, list] of [['required', required?.actions ?? []], ['actions', defaults ?? []]] as const) {
      for (const action of list) {
        if (!actions.has(action)) problems.push(`${where}: "${action}" in ${part} is not one of the plugin's own actions (${plugin}.…, in permissions.actions)`)
      }
    }
    const manages = listOf(own(role, 'manages'))
    if (!manages) problems.push(`${where}: manages must be a list of the plugin's roles`)
    if (required?.gives && own(role, 'manages') !== undefined) problems.push(`${where}: give roles with team.roles.give or manages, not both`)
    const gives = required?.gives ?? manages ?? []
    for (const other of gives) if (!Object.hasOwn(roles, other)) problems.push(`${where}: "${other}" in ${required?.gives ? 'team.roles.give' : 'manages'} is not one of the plugin's own roles`)
  }
  return problems
}

/**
 * A plugin's team roles as consent lines (plugin roles): `role <name>`, and per role what it always holds, holds by
 * default and which roles it gives (`team.roles.give` or `manages`, the same line, so moving from one to the other asks
 * nothing again). A new line is something an update asks again.
 */
export function teamRoleLines(permissions: { roles?: unknown } | undefined): string[] {
  return declaredRoleRecords(permissions).flatMap(([name, role]) => [
    `role ${name}`,
    ...(requiredOf(role.required)?.actions ?? []).map(action => `role ${name} always holds ${action}`),
    ...(listOf(role.actions) ?? []).map(action => `role ${name} holds ${action}`),
    ...givesOf(role).map(other => `role ${name} manages ${other}`)
  ])
}

/** A plugin's roles as declared, each only checked to be an object: for the consent, which shows any manifest. */
function declaredRoleRecords(permissions: { roles?: unknown } | undefined): [string, Record<string, unknown>][] {
  const roles = permissions?.roles
  if (!isRecord(roles)) return []
  return Object.keys(roles).flatMap((name) => {
    const role = roles[name]
    return isRecord(role) ? [[name, role] as [string, Record<string, unknown>]] : []
  })
}

/** A declared role as core keeps it, or null when it hasn't the shape `teamRoleProblems` checks in full at load. */
function declaredTeamRole(role: Record<string, unknown>): DeclaredTeamRole | null {
  const required = requiredOf(role.required)
  const actions = listOf(role.actions)
  const manages = listOf(role.manages)
  if (typeof role.label !== 'string' || (role.description !== undefined && typeof role.description !== 'string') || !required || !actions || !manages) return null
  return { label: role.label, ...(typeof role.description === 'string' ? { description: role.description } : {}), required: required.actions, actions, gives: required.gives ?? manages }
}

/** A plugin's roles as declared, read safely: for the team part's sync. */
export function declaredTeamRoles(permissions: { roles?: unknown } | undefined): [string, DeclaredTeamRole][] {
  return declaredRoleRecords(permissions).flatMap(([name, record]) => {
    const role = declaredTeamRole(record)
    return role ? [[name, role] as [string, DeclaredTeamRole]] : []
  })
}
