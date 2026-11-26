/**
 * Every permission-checked operation of SHADE itself. Modules add their own (see `ActionRegistry`). Services call `assertCan(actor, '<action>')` first;
 * `ROLE_PERMISSIONS` (`permissions.ts`) maps roles to these.
 */
export const CORE_ACTIONS = [
  /**
   * Read the site's published content and its shared parts: settings, languages, data sources, and what
   * plugins add to the read API (read tokens, editors, the ai role). Entries are `collections.<slug>.*`.
   */
  'content.read',

  'media.read',
  'media.upload',
  'media.update',
  'media.delete',

  'settings.read',
  'settings.update',
  /**
   * Read records that hold personal data: accounts, the email log. Admins only, never part of a custom role
   * (`settings.read` is, for the settings screens).
   */
  'private.read',
  /**
   * Give and take accounts' roles, which plugins declare (decision 0009), on the user's screen. Admins only, never
   * part of a custom role, never a plugin's: a role may let its members give roles themselves.
   */
  'accounts.roles',
  /**
   * See the organisations accounts belong to (decision 0009 point 28): their members, Memberships and invitations, which
   * are personal data. Admins only, never part of a custom role.
   */
  'accounts.organisations.read',
  /** Start, rename and delete organisations, invite to them and change their members (decision 0009 point 28). */
  'accounts.organisations.manage',

  'team.read',
  'team.manage',
  /**
   * Give and take a plugin's team roles on the Team screen (decision 0010 point 3, was a role's `manages`): its grant
   * names the roles. Held through a plugin's team role, for roles of the same plugin; admins manage everyone with
   * `team.manage`.
   */
  'team.roles.give',

  'tokens.read',
  'tokens.manage',

  'audit.read',
  /**
   * Export the audit log as CSV or NDJSON after signing in again (decision 0018 point 12). The admin role only: never a custom
   * role's, a token's, a plugin's or MCP's.
   */
  'audit.export',
  /** Read the error log and the security alerts (decision 0018). Admins only, never part of a custom role. */
  'errors.read',
  /**
   * Resolve and reopen error groups, switch security alert rules on and off (decision 0018). Admins only, never part
   * of a custom role, never a read token's.
   */
  'errors.manage',

  'rebuild.read',
  'rebuild.trigger',
  /** The site builder reports how a build went. Only a build API token gets it (`can`), within its owner's role. */
  'build.report',
  /**
   * A plugin's own actor asks for a rebuild of the frontends after a change of its own (`requestRebuild`, decision
   * 0012), only when its manifest's `uses` lists it. An editor's changes ask without it.
   */
  'rebuild.request',

  /**
   * Send core's own email (decision 0010 point 16): alerts, invitations, password links, form notifications. Held by the
   * `system` actor and admins; services that send mail for a person send it as the system (`systemContext`). A
   * plugin's mail needs its `email` capability instead, never this action.
   */
  'email.send',

  /** See the plugin catalog. */
  'plugins.read',
  /** Switch plugins on and off, change their settings (decision 0011). */
  'plugins.manage',
  /**
   * Switch the optional core features (data sources, webhooks, realtime updates, notify, files) on
   * and off (decision 0003 point 20.5). Admins only, never a custom role's, a plugin's or MCP's.
   */
  'features.manage',
  /**
   * Switch maintenance mode on and off, and work in the admin while it is on (decision 0004 point 14). The admin role only:
   * never a custom role's, a token's, a plugin's or MCP's.
   */
  'maintenance.manage',

  /** See the client's programs and their declarations (decision 0006 point 2). Admins only, never a custom role's. */
  'programs.read',
  /**
   * Register, approve and revoke the client's programs, which gives each one a token of its own (decision 0006 point 2).
   * Admins only: never a custom role's, a plugin's, a program's, MCP's or the system's.
   */
  'programs.manage',

  /**
   * Download a backup from the admin, still encrypted, after signing in again (decision 0007 point 10). The admin role only:
   * never a custom role's, a token's, a plugin's or MCP's.
   */
  'backups.download',
  /**
   * Export the whole instance as one readable `.tar` after signing in again (decision 0007 point 11). The admin role only:
   * never a custom role's, a token's, a plugin's or MCP's.
   */
  'instance.export',
  /**
   * Load a content export into an empty instance (decision 0007 point 11.12), from the console only. The admin role only:
   * never a custom role's, a token's, a plugin's or MCP's.
   */
  'instance.import',
  /**
   * See the update history: SHADE's and the plugins' versions over time, the migrations and the backup before each
   * (decision 0004 point 6). The admin role only: never a custom role's, a token's, a plugin's or MCP's.
   */
  'upgrades.read',
  /**
   * Preview an update from a release file: the operator steps, the migrations and the plugins that won't run after it
   * (decision 0004 point 6). The admin role only: never a custom role's, a token's, a plugin's or MCP's.
   */
  'upgrades.preview'
] as const

export type CoreAction = (typeof CORE_ACTIONS)[number]

/**
 * What can never hold an action, whatever its grants say (decision 0010 point 4). Every action is declared with its
 * classes: core's below, a collection's from its verb and its definition, a plugin's in `permissions.actions`. Which
 * principal may hold which class is `CEILINGS` (`permissions.ts`).
 * - `admin`: only the admin role (and core's own work, within its fixed set): never a custom or plugin role, the editor
 *   or AI role, a plugin or a program.
 * - `in-person`: a team member who signed in, never a token.
 * - `reauth`: every use signs in again first (`confirmIdentity`), so never a token, a plugin or a program.
 * - `never-plugin`: never a plugin's own actor or a program.
 * - `never-ai`: never an AI team member or MCP.
 */
export const ACTION_CLASSES = ['admin', 'in-person', 'reauth', 'never-plugin', 'never-ai'] as const
export type ActionClass = (typeof ACTION_CLASSES)[number]

/**
 * The classes of every core action (decision 0010 point 4). An empty list is a decision too: nothing beyond grants
 * limits who holds it. The type makes a new core action fail to compile until its classes are decided here.
 */
export const CORE_ACTION_CLASSES: Readonly<Record<CoreAction, readonly ActionClass[]>> = {
  'content.read': [],
  'media.read': [],
  'media.upload': ['never-ai'],
  'media.update': [],
  'media.delete': ['never-plugin', 'never-ai'],
  'settings.read': ['never-plugin', 'never-ai'],
  'settings.update': ['admin'],
  'private.read': ['admin'],
  'accounts.roles': ['admin', 'in-person'],
  'accounts.organisations.read': ['admin'],
  'accounts.organisations.manage': ['admin', 'in-person'],
  'team.read': ['admin', 'in-person'],
  'team.manage': ['admin', 'in-person'],
  // Not `admin`: a plugin's team role holds it, for its own plugin's roles only (`team/server/roles.ts`).
  'team.roles.give': ['in-person', 'never-ai'],
  'tokens.read': ['admin', 'in-person'],
  'tokens.manage': ['admin', 'in-person'],
  'audit.read': ['admin'],
  'audit.export': ['admin', 'in-person', 'reauth'],
  'errors.read': ['admin'],
  'errors.manage': ['admin', 'in-person'],
  'rebuild.read': ['never-plugin', 'never-ai'],
  'rebuild.trigger': ['never-plugin', 'never-ai'],
  'build.report': ['never-plugin', 'never-ai'],
  'rebuild.request': ['never-ai'],
  'email.send': ['admin'],
  'plugins.read': ['admin'],
  // Approving a package signs in again (`confirmIdentity`), but switching plugins on and off doesn't: no `reauth`.
  'plugins.manage': ['admin'],
  'features.manage': ['admin'],
  'maintenance.manage': ['admin', 'in-person'],
  'programs.read': ['admin', 'in-person'],
  // Approving a program signs in again (`confirmIdentity`), registering and revoking don't: no `reauth`.
  'programs.manage': ['admin', 'in-person'],
  'backups.download': ['admin', 'in-person', 'reauth'],
  'instance.export': ['admin', 'in-person', 'reauth'],
  'instance.import': ['admin', 'in-person'],
  'upgrades.read': ['admin', 'in-person'],
  'upgrades.preview': ['admin', 'in-person']
}

/**
 * Steps (decision 0010 point 4): parts of what someone does that only a ceiling limits. Every principal holds them but
 * core's own work, which holds exactly `SYSTEM_ACTIONS`; no role, token or `uses` grants them, so they are not
 * registered actions (`listActions`, the Roles screen) and nobody chooses them. A step is checked beside the action
 * of what it is part of, which the grants decide.
 * - `team.sign-in`: signing in to the admin, by any way; never an AI team member, which works through MCP only.
 * - `team.sign-in.without-provider`: signing in without the identity provider where it is required (decision 0009 point 10.7).
 * - `content.preview.make`: making a preview link of entries (with `content.read`), as a person signed in.
 * - `ai.changes.revert`: undoing an AI change (with the entry's update): a person's decision.
 * - `media.edit`: changing an item beyond its alt texts (with `media.update`): its focal point, its name, its file; and
 *   the alt texts of an item published content uses, which reach the site without anyone publishing them.
 */
export const CORE_STEPS = {
  'team.sign-in': ['in-person', 'never-ai'],
  'team.sign-in.without-provider': ['admin', 'in-person'],
  'content.preview.make': ['in-person', 'never-ai'],
  'ai.changes.revert': ['never-ai'],
  'media.edit': ['never-ai']
} as const satisfies Readonly<Record<string, readonly ActionClass[]>>

export type CoreStep = keyof typeof CORE_STEPS

/** Whether `action` is one of core's steps (`CORE_STEPS`). */
export const isStep = (action: string): action is CoreStep => Object.hasOwn(CORE_STEPS, action)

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
export interface ActionRegistry extends Record<CoreAction | CoreStep, true> {}

/** Any registered action name (core + augmented module actions). */
export type Action = keyof ActionRegistry & string

/** Module action names are namespaced: `<module-name>.<resource>.<verb>`. */
export type PluginActionName<N extends string = string> = `${N}.${string}`
