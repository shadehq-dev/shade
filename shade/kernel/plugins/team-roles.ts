/*
 * Plugin roles: the team roles a plugin declares in `permissions.roles`, kept by the team part as custom roles of that
 * plugin (`custom_roles.plugin`). Browser-safe, no imports beyond the names: a manifest is read here before it is
 * checked, so everything takes malformed input without throwing and finds only a role's own entries.
 *
 * A role names only the plugin's own actions and the plugin's own roles: a core action, another plugin's action or
 * another plugin's role is refused at load. `manages` is no grant the plugin's code can use: core's team services read
 * it (a holder may manage the members whose role it lists, from the Team screen).
 */
import { pluginKey } from './names.ts'

/**
 * A team role as a plugin declares it, by a short name (`shop-manager`):
 * - `label` and `description`: what the Roles screen shows (translation keys of the plugin's admin texts, or text);
 * - `required`: the plugin's actions the role always holds; an admin can't remove them;
 * - `actions`: the plugin's actions it holds by default beyond those, which an admin may change;
 * - `manages`: the plugin's roles whose members a holder may invite, create, remove and move between these roles.
 */
export interface PluginTeamRole<A extends string = string> {
  label: string
  description?: string
  required?: readonly A[]
  actions?: readonly A[]
  manages?: readonly string[]
}

/** The keys a role may have; any other is refused, never ignored. */
export const TEAM_ROLE_KEYS: readonly string[] = ['label', 'description', 'required', 'actions', 'manages']

/** How much a manifest may declare. */
export const TEAM_ROLE_LIMITS = { roles: 50, labelLength: 120, descriptionLength: 300 } as const

const SHORT_KEY = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** The key a plugin's role is stored and given under: `<plugin>.<role>` (`commerce.shop-manager`). */
export const teamRoleKey = (plugin: string, role: string): string => pluginKey(plugin, role)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const own = (record: Record<string, unknown>, key: string): unknown => (Object.hasOwn(record, key) ? record[key] : undefined)

/** A role's list (`required`, `actions`, `manages`) as strings, or null when it is not a list of strings. */
function listOf(value: unknown): string[] | null {
  if (value === undefined) return []
  return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : null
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
    for (const part of ['required', 'actions'] as const) {
      const list = listOf(own(role, part))
      if (!list) {
        problems.push(`${where}: ${part} must be a list of the plugin's actions`)
        continue
      }
      for (const action of list) {
        if (!actions.has(action)) problems.push(`${where}: "${action}" in ${part} is not one of the plugin's own actions (${plugin}.…, in permissions.actions)`)
      }
    }
    const manages = listOf(own(role, 'manages'))
    if (!manages) problems.push(`${where}: manages must be a list of the plugin's roles`)
    else for (const other of manages) if (!Object.hasOwn(roles, other)) problems.push(`${where}: "${other}" in manages is not one of the plugin's own roles`)
  }
  return problems
}

/**
 * A plugin's team roles as consent lines (plugin roles): `role <name>`, and per role what it always holds, holds by
 * default and manages. A new line is something an update asks again.
 */
export function teamRoleLines(permissions: { roles?: unknown } | undefined): string[] {
  return declaredRoleRecords(permissions).flatMap(([name, role]) => [
    `role ${name}`,
    ...(listOf(role.required) ?? []).map(action => `role ${name} always holds ${action}`),
    ...(listOf(role.actions) ?? []).map(action => `role ${name} holds ${action}`),
    ...(listOf(role.manages) ?? []).map(other => `role ${name} manages ${other}`)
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

/** Whether `role` has the shape of a declared role (what `teamRoleProblems` checks in full at load). */
function isPluginTeamRole(role: Record<string, unknown>): role is Record<string, unknown> & PluginTeamRole {
  return typeof role.label === 'string'
    && (role.description === undefined || typeof role.description === 'string')
    && listOf(role.required) !== null && listOf(role.actions) !== null && listOf(role.manages) !== null
}

/** A plugin's roles as declared, read safely: for the team part's sync. */
export function declaredTeamRoles(permissions: { roles?: unknown } | undefined): [string, PluginTeamRole][] {
  return declaredRoleRecords(permissions).flatMap(([name, role]) => (isPluginTeamRole(role) ? [[name, role] as [string, PluginTeamRole]] : []))
}
