import * as z from 'zod'

/**
 * Every permission-checked operation of SHADE itself. Modules add their own (see `ActionRegistry`). Services call `assertCan(actor, '<action>')` first;
 * `ROLE_PERMISSIONS` in @shadecms/core maps roles to these.
 */
export const CORE_ACTIONS = [
  'pages.read',
  'pages.create',
  /** Edit metadata and save drafts. */
  'pages.update',
  'pages.publish',
  'pages.delete',

  'media.read',
  'media.upload',
  'media.update',
  'media.delete',

  'theme.read',
  'theme.update',

  'settings.read',
  'settings.update',

  'users.read',
  'users.manage',

  'tokens.read',
  'tokens.manage',

  'audit.read',

  'deploy.read',
  'deploy.trigger',

  /** See the plugin catalog. */
  'plugins.read',
  /** Switch plugins on and off, change their settings (decision 0011). */
  'plugins.manage',

  'redirects.read',
  /** Add and remove redirects (decision 0012); renamed pages add theirs automatically. */
  'redirects.manage',

  'releases.read',
  /** Create releases, change what is in them, publish or schedule them (decision 0038). Publishing also needs each item's publish permission. */
  'releases.manage'
] as const

export type CoreAction = (typeof CORE_ACTIONS)[number]

/** Alias of CORE_ACTIONS. */
export const ACTIONS = CORE_ACTIONS

/**
 * Registry of every action name, core and module. Modules add theirs by declaration merging, next to
 * the runtime registration in their manifest (`permissions.actions`):
 *
 * ```ts
 * declare module '@shadecms/shade/schema' {
 *   interface ActionRegistry {
 *     'appointments.read': true
 *   }
 * }
 * ```
 *
 * `can(actor, 'appointments.raed')` then fails to compile anywhere the module is imported.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ActionRegistry extends Record<CoreAction, true> {}

/** Any registered action name (core + augmented module actions). */
export type Action = keyof ActionRegistry & string

/** Module action names are namespaced: `<module-name>.<resource>.<verb>`. */
export type PluginActionName<N extends string = string> = `${N}.${string}`

/** Runtime check for core action names (module actions are checked against the permission registry). */
export const CoreActionSchema = z.enum(CORE_ACTIONS)
