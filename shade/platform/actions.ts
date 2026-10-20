/**
 * Every permission-checked operation of SHADE itself. Modules add their own (see `ActionRegistry`). Services call `assertCan(actor, '<action>')` first;
 * `ROLE_PERMISSIONS` (`permissions.ts`) maps roles to these.
 */
export const CORE_ACTIONS = [
  /**
   * Read the site's published content and its shared parts: settings, languages, block types, data sources, and what
   * plugins add to the read API (read tokens, editors, the ai role). Entries are `collections.<slug>.*`.
   */
  'site.read',

  'media.read',
  'media.upload',
  'media.update',
  'media.delete',

  'settings.read',
  'settings.update',
  /**
   * Read records that hold personal data: visitors, payments, the email log. Admins only, never part of a custom role
   * (`settings.read` is, for the settings screens).
   */
  'private.read',
  /**
   * Give and take visitors' groups, which plugins declare (decision 0070), on the visitor's screen. Admins only, never
   * part of a custom role, never a plugin's: a group may let its members give groups themselves.
   */
  'visitors.groups',

  'users.read',
  'users.manage',

  'tokens.read',
  'tokens.manage',

  'audit.read',
  /** Read the error log and the security alerts (decision 0054). Admins only, never part of a custom role. */
  'errors.read',
  /**
   * Resolve and reopen error groups, switch security alert rules on and off (decision 0054). Admins only, never part
   * of a custom role, never a read token's.
   */
  'errors.manage',

  'deploy.read',
  'deploy.trigger',
  /** The site builder reports how a build went. Only a build API token gets it (`can`), within its owner's role. */
  'deploy.report',
  /**
   * A plugin's own actor asks for a rebuild of the frontends after a change of its own (`requestRebuild`, decision
   * 0059), only when its manifest's `uses` lists it. An editor's changes ask without it.
   */
  'deploy.request',

  /** See the plugin catalog. */
  'plugins.read',
  /** Switch plugins on and off, change their settings (decision 0011). */
  'plugins.manage',

  'releases.read',
  /** Create releases, change what is in them, publish or schedule them (decision 0038). Publishing also needs each item's publish permission. */
  'releases.manage'
] as const

export type CoreAction = (typeof CORE_ACTIONS)[number]

/**
 * Registry of every action name, core and module. Modules add theirs by declaration merging, next to
 * the runtime registration in their manifest (`permissions.actions`):
 *
 * ```ts
 * declare module '@shadestack/core/schema' {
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
