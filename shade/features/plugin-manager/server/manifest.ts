import { CORE_ACTIONS } from '../../../kernel/actions.ts'
// Its alert rules register with the errors part (review foundation 9).
import './alerts.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { declaredActionsOf, type ShadePlugin } from '../../../kernel/plugins/define.ts'
import { repeatProblems } from '../../../kernel/plugins/names.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { builtinCollections, holdsJson, type FieldDescriptor } from '../../entries/shared/index.ts'
import { adminPathProblem, PluginAdminPart, sidebarEntriesOf, type PluginAdmin } from '../shared/admin-parts.ts'
// The capabilities without a provider of their own, and those carried from the core parts (decision 0011).
import { adminPlaceLines } from './capability-definitions.ts'
import { OAUTH_NAME, OAUTH_RESERVED_PARAMS } from '../../../kernel/protection/oauth.ts'
import type { PluginOAuthProvider } from '../shared/oauth.ts'
import { isDeclaredHost } from './network.ts'

declare module '../../../kernel/plugins/define' {
  interface ShadePlugin<N extends string = string> {
    /**
     * Settings edited on the Plugins page with the standard field components (decision 0011). A plugin whose
     * required settings are empty "needs setup" and cannot be switched on. Its server code reads them with
     * `getPluginSettings`.
     */
    settings?: {
      fields: readonly FieldDescriptor[]
      /**
       * Names of top-level text fields that hold secrets (API keys, webhook signing secrets): encrypted in the
       * database and never sent back to the browser.
       */
      secrets?: readonly string[]
    }
    /**
     * Where the plugin appears in the admin (decision 0012; `shared/admin-parts.ts`): its pages, sidebar entries (in
     * "Extensions", or in a group of its own), cards on the dashboard, panels beside the entry editor, panels on a
     * contact of the People screen (decision 0002 point 24.5) and sections of the Settings screen. Each a .vue file compiled like its pages. Widgets and panels show to editors who may
     * perform their `requires`, settings sections to admins only; nothing shows while the plugin is off. Not for
     * untrusted plugins, which describe their admin pages with fields instead (decision 0011).
     */
    admin?: PluginAdmin<N>
    /**
     * The origins the plugin's admin screens frame (decision 0012): the website plugin's Preview address, whose
     * /preview its theme screen shows. Read when the admin is served (at most every 10 seconds), with the system's
     * context made for the plugin (its settings), so a changed setting needs no restart; only `http(s)://host[:port]`
     * origins count. Added to the admin's `frame-src` while the plugin is on.
     */
    adminFrames?: (ctx: ServiceContext) => Promise<readonly string[]>
    /**
     * OAuth2 providers the plugin connects accounts at (experimental, decision 0002 point 9.9): the authorization code
     * flow with PKCE, run by core. An admin connects an account from `/api/plugins/oauth/<plugin>/<provider>/start`;
     * core keeps the tokens sealed, refreshes them before they end, seals them again on `rotate-secrets` and revokes
     * them when the plugin is uninstalled. The plugin calls the provider's API with `oauthFetch`. Trusted plugins only.
     */
    oauth?: Readonly<Record<string, PluginOAuthProvider>>
  }
}

registerManifestPart({
  key: 'settings',
  /** Field names unique; `secrets` name top-level text fields; webhook routes name one of them. */
  validate: (plugin, problems) => {
    const names = new Set<string>()
    for (const field of plugin.settings?.fields ?? []) {
      if (names.has(field.name)) problems.push(`setting "${field.name}" is declared twice`)
      names.add(field.name)
    }
    // A json field's check runs when an entry is saved, never on settings (decision 0008).
    if (holdsJson(plugin.settings?.fields ?? [])) problems.push('settings may not hold a json field: only collections run its check')
    const secrets = new Set<string>(plugin.settings?.secrets ?? [])
    for (const secret of secrets) {
      const field = plugin.settings?.fields.find(candidate => candidate.name === secret)
      if (field?.kind !== 'text') problems.push(`secret "${secret}" must be a text setting`)
    }
    for (const route of plugin.server?.routes ?? []) {
      if (!route.webhook) continue
      for (const name of [route.webhook.secret, route.webhook.previousSecret]) {
        if (name !== undefined && !secrets.has(name)) problems.push(`webhook route ${route.path}: "${name}" is not a secret setting`)
      }
    }
  }
})

const COLLECTION_VERBS = new Set(['read', 'create', 'update', 'publish', 'delete'])
const CORE = new Set<string>(CORE_ACTIONS)

/**
 * What is wrong with an action the plugin's admin part names (`requires`): it must be one of the plugin's own
 * actions (declared in `permissions.actions`), a core action, or an action of core's collections or the plugin's own.
 * Another plugin's action, or one SHADE doesn't know, is refused: the part would never show, or show to the wrong
 * editors.
 */
function requiresProblem(plugin: ShadePlugin, where: string, action: string, collections: ReadonlySet<string>): string | null {
  if (action.startsWith(`${plugin.name}.`)) {
    return declaredActionsOf(plugin.permissions).includes(action) ? null : `${where}: "${action}" is not one of the plugin's own actions (permissions.actions)`
  }
  if (CORE.has(action)) return null
  const collection = /^collections\.([a-z0-9-]+)\.([a-z]+)$/.exec(action)
  if (collection && COLLECTION_VERBS.has(collection[2]!) && collections.has(collection[1]!)) return null
  return `${where}: "${action}" is neither one of the plugin's own actions, a core action, nor an action of core's collections or the plugin's own`
}

/** The admin pages' paths and route names, and any page name used twice. */
function adminPageProblems(admin: PluginAdmin, name: string, problems: string[]): void {
  for (const page of admin.pages ?? []) {
    const problem = adminPathProblem(`admin page "${page.path}"`, page.path, 'page', name)
    if (problem) problems.push(problem)
    // A route's name is the router's key: one without the plugin's name could replace a route of the admin's own.
    if (page.name !== undefined && page.name !== name && !page.name.startsWith(`${name}-`)) {
      problems.push(`admin page "${page.path}": its name "${page.name}" must be "${name}" or start with "${name}-", so it never replaces a route of the admin`)
    }
  }
  problems.push(...repeatProblems('page name', (admin.pages ?? []).flatMap(page => (page.name === undefined ? [] : [page.name]))))
}

/** The sidebar entries' links, badges, required actions and sections. */
function adminSidebarProblems(plugin: ShadePlugin, admin: PluginAdmin, collections: ReadonlySet<string>, problems: string[]): void {
  for (const entry of sidebarEntriesOf(admin)) {
    for (const problem of [adminPathProblem(`sidebar entry "${entry.label}"`, entry.to, 'link', plugin.name), entry.badge ? adminPathProblem(`the badge of sidebar entry "${entry.label}"`, entry.badge, 'badge', plugin.name) : null]) {
      if (problem) problems.push(problem)
    }
    const problem = requiresProblem(plugin, `sidebar entry "${entry.label}"`, entry.requires, collections)
    if (problem) problems.push(problem)
    // The Inbox is one row, fed by inbox sources (decision 0012 point 12): no entry is listed there.
    if ((entry.section as string) === 'inbox') problems.push(`sidebar entry "${entry.label}" may not be in the inbox section: declare what waits as an inbox source (admin.inbox)`)
    if (entry.section && entry.area === 'settings') problems.push(`sidebar entry "${entry.label}" is in the settings area, which has no sections: leave out its section`)
  }
  const group = admin.sidebar && !Array.isArray(admin.sidebar) ? admin.sidebar.group : undefined
  if ((group?.section as string | undefined) === 'inbox') problems.push(`sidebar group "${group!.label}" may not be in the inbox section: declare what waits as an inbox source (admin.inbox)`)
}

/** The inbox sources' routes, links and required actions (decision 0012 point 12). */
function adminInboxProblems(plugin: ShadePlugin, admin: PluginAdmin, collections: ReadonlySet<string>, problems: string[]): void {
  for (const source of admin.inbox ?? []) {
    const where = `inbox source "${source.id}"`
    const found = [
      adminPathProblem(`the count of ${where}`, source.count, 'badge', plugin.name),
      adminPathProblem(`the items of ${where}`, source.items, 'badge', plugin.name),
      adminPathProblem(where, source.to, 'link', plugin.name),
      requiresProblem(plugin, where, source.requires, collections)
    ]
    for (const problem of found) if (problem) problems.push(problem)
  }
}

/** The search sources' routes and required actions (decision 0012 point 12). */
function adminSearchProblems(plugin: ShadePlugin, admin: PluginAdmin, collections: ReadonlySet<string>, problems: string[]): void {
  for (const source of admin.search ?? []) {
    const where = `search source "${source.id}"`
    const found = [
      adminPathProblem(`the route of ${where}`, source.route, 'badge', plugin.name),
      requiresProblem(plugin, where, source.requires, collections)
    ]
    for (const problem of found) if (problem) problems.push(problem)
  }
}

/** The list actions' links and the widgets' required actions. */
function adminActionAndWidgetProblems(plugin: ShadePlugin, admin: PluginAdmin, collections: ReadonlySet<string>, problems: string[]): void {
  for (const action of admin.listActions ?? []) {
    const problem = adminPathProblem(`list action "${action.label}"`, action.to, 'link', plugin.name)
    if (problem) problems.push(problem)
  }
  for (const widget of admin.widgets ?? []) {
    const problem = requiresProblem(plugin, `widget "${widget.id}"`, widget.requires, collections)
    if (problem) problems.push(problem)
  }
}

/** The panels beside collections, and the contact and organisation panels: their required actions and collections. */
function adminPanelProblems(plugin: ShadePlugin, admin: PluginAdmin, collections: ReadonlySet<string>, problems: string[]): void {
  for (const panel of admin.panels ?? []) {
    const problem = requiresProblem(plugin, `panel "${panel.id}"`, panel.requires, collections)
    if (problem) problems.push(problem)
    for (const slug of panel.collections ?? []) {
      if (!collections.has(slug)) problems.push(`panel "${panel.id}": "${slug}" is not one of core's collections or the plugin's own`)
    }
    problems.push(...repeatProblems(`collection of panel "${panel.id}"`, panel.collections ?? []))
  }
  for (const panel of admin.contactPanels ?? []) {
    const problem = requiresProblem(plugin, `contact panel "${panel.id}"`, panel.requires, collections)
    if (problem) problems.push(problem)
  }
  for (const panel of admin.organisationPanels ?? []) {
    const problem = requiresProblem(plugin, `organisation panel "${panel.id}"`, panel.requires, collections)
    if (problem) problems.push(problem)
  }
}

/** The entry editor's and list's slots: on core's collections or the plugin's own; a column's route is one of the plugin's. */
function adminSlotProblems(plugin: ShadePlugin, admin: PluginAdmin, collections: ReadonlySet<string>, problems: string[]): void {
  const slots = [
    ...(admin.entryActions ?? []).map(slot => ({ where: `entry action "${slot.id}"`, ...slot })),
    ...(admin.entryChips ?? []).map(slot => ({ where: `entry chip "${slot.id}"`, ...slot })),
    ...(admin.entryColumns ?? []).map(column => ({ where: `entry column "${column.id}"`, ...column }))
  ]
  for (const slot of slots) {
    const problem = requiresProblem(plugin, slot.where, slot.requires, collections)
    if (problem) problems.push(problem)
    for (const slug of slot.collections ?? []) {
      if (!collections.has(slug)) problems.push(`${slot.where}: "${slug}" is not one of core's collections or the plugin's own`)
    }
    problems.push(...repeatProblems(`collection of ${slot.where}`, slot.collections ?? []))
  }
  for (const column of admin.entryColumns ?? []) {
    const problem = adminPathProblem(`the route of entry column "${column.id}"`, column.route, 'badge', plugin.name)
    if (problem) problems.push(problem)
    problems.push(...repeatProblems(`filter option of entry column "${column.id}"`, (column.filter?.options ?? []).map(option => option.value)))
  }
}

/** Any id used twice within one kind of place. */
function adminRepeatProblems(admin: PluginAdmin, problems: string[]): void {
  problems.push(...repeatProblems('entry action', (admin.entryActions ?? []).map(slot => slot.id)))
  problems.push(...repeatProblems('entry chip', (admin.entryChips ?? []).map(slot => slot.id)))
  problems.push(...repeatProblems('entry column', (admin.entryColumns ?? []).map(column => column.id)))
  problems.push(...repeatProblems('widget', (admin.widgets ?? []).map(widget => widget.id)))
  problems.push(...repeatProblems('panel', (admin.panels ?? []).map(panel => panel.id)))
  problems.push(...repeatProblems('contact panel', (admin.contactPanels ?? []).map(panel => panel.id)))
  problems.push(...repeatProblems('organisation panel', (admin.organisationPanels ?? []).map(panel => panel.id)))
  problems.push(...repeatProblems('settings section', (admin.settings ?? []).map(section => section.id)))
  problems.push(...repeatProblems('inbox source', (admin.inbox ?? []).map(source => source.id)))
  problems.push(...repeatProblems('search source', (admin.search ?? []).map(source => source.id)))
}

/*
 * The admin's parts of a plugin (decision 0012): checked like every part of the manifest (decision 0003), all at
 * once and before anything loads. Nothing is registered on the server: the admin reads the parts (development
 * plugins' at build time, server packages' from the API). Untrusted plugins may not have this part (its admin places' capability is trusted plugins' only):
 * they describe their admin pages with fields (decision 0011), and admin slots for them would need a decision of
 * their own (platform plan, rule 3).
 */
registerManifestPart({
  key: 'admin',
  validate: (plugin, problems) => {
    if (plugin.admin === undefined) return
    const parsed = PluginAdminPart.safeParse(plugin.admin)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) problems.push(`admin${issue.path.map(part => `.${String(part)}`).join('')}: ${issue.message}`)
      return
    }
    const admin = plugin.admin!
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    const collections = new Set([...builtinCollections.map(collection => collection.slug as string), ...own])
    adminPageProblems(admin, plugin.name, problems)
    adminSidebarProblems(plugin, admin, collections, problems)
    adminActionAndWidgetProblems(plugin, admin, collections, problems)
    adminPanelProblems(plugin, admin, collections, problems)
    adminSlotProblems(plugin, admin, collections, problems)
    adminInboxProblems(plugin, admin, collections, problems)
    adminSearchProblems(plugin, admin, collections, problems)
    adminRepeatProblems(admin, problems)
  },
  // Where it shows besides its pages (decision 0012), under the adminPlaces entry: for information only.
  capabilityLines: (plugin) => {
    const lines = adminPlaceLines(plugin.admin)
    return lines.length ? { adminPlaces: lines } : {}
  }
})

registerManifestPart({
  key: 'adminFrames',
  validate: (plugin, problems) => {
    if (plugin.adminFrames !== undefined && typeof plugin.adminFrames !== 'function') problems.push('adminFrames must be a function (ctx) giving origins')
  },
  capabilityLines: plugin => (plugin.adminFrames ? { allowedSources: ['admin frame (from its settings)'] } : {})
})

/** What is wrong with an endpoint address: https, no credentials or fragment; a server-side one on a declared host. */
function endpointProblem(where: string, value: unknown, hosts: readonly string[] | null): string | null {
  let url: URL
  try {
    url = new URL(String(value))
  } catch {
    return `${where} is not an address`
  }
  if (url.protocol !== 'https:') return `${where} must be https`
  if (url.username || url.password || url.hash) return `${where} may not hold credentials or a fragment`
  if (hosts && (url.port !== '' || !isDeclaredHost(url.hostname, hosts))) return `${where}: ${url.host} is not a host the network capability names`
  return null
}

registerManifestPart({
  key: 'oauth',
  /**
   * Each provider: a name like an account's; https endpoints, the token and revocation endpoints on hosts the
   * `network` capability names (SHADE calls them, the admin's browser only the authorization endpoint); scopes; a
   * client id setting and a secret client secret setting; no extra parameter SHADE sets itself.
   */
  validate: (plugin, problems) => {
    if (plugin.oauth === undefined) return
    if (typeof plugin.oauth !== 'object' || plugin.oauth === null) {
      problems.push('oauth must name providers')
      return
    }
    const hosts = plugin.capabilities?.network?.hosts ?? []
    const fields = new Set((plugin.settings?.fields ?? []).map(field => field.name))
    const secrets = new Set<string>(plugin.settings?.secrets ?? [])
    for (const [name, provider] of Object.entries(plugin.oauth)) {
      const where = `oauth provider "${name}"`
      if (!OAUTH_NAME.test(name)) problems.push(`${where}: a name is lower-case letters, digits and dashes, starting with a letter, at most 32`)
      const found = [
        endpointProblem(`${where}: authorizeUrl`, provider.authorizeUrl, null),
        endpointProblem(`${where}: tokenUrl`, provider.tokenUrl, hosts),
        provider.revokeUrl === undefined ? null : endpointProblem(`${where}: revokeUrl`, provider.revokeUrl, hosts)
      ]
      for (const problem of found) if (problem) problems.push(problem)
      if (!Array.isArray(provider.scopes) || provider.scopes.some(scope => typeof scope !== 'string' || !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope))) {
        problems.push(`${where}: scopes must be a list of scope names`)
      }
      if (!fields.has(provider.clientId)) problems.push(`${where}: clientId "${provider.clientId}" is not a setting`)
      if (provider.clientSecret !== undefined && !secrets.has(provider.clientSecret)) problems.push(`${where}: clientSecret "${provider.clientSecret}" is not a secret setting`)
      for (const param of Object.keys(provider.authorizeParams ?? {})) {
        if (OAUTH_RESERVED_PARAMS.includes(param)) problems.push(`${where}: the authorization parameter "${param}" is SHADE's to set`)
      }
    }
  }
})
