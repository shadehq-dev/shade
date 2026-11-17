import { CORE_ACTIONS } from '../../../kernel/actions.ts'
// Its alert rules register with the errors part (review foundation 9).
import './alerts.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { declaredActionsOf, type ShadePlugin } from '../../../kernel/plugins/define.ts'
import { repeatProblems } from '../../../kernel/plugins/names.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { builtinCollections, holdsJson, type FieldDescriptor } from '../../entries/shared/index.ts'
import { adminPathProblem, PluginAdminPart, sidebarEntriesOf, type PluginAdmin } from '../shared/admin-parts.ts'
// The capabilities without a provider of their own, and those carried from the core parts (decision 0008).
import { adminPlaceLines } from './capability-definitions.ts'

declare module '../../../kernel/plugins/define' {
  interface ShadePlugin<N extends string = string> {
    /**
     * Settings edited on the Plugins page with the standard field components (decision 0007). A plugin whose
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
     * Where the plugin appears in the admin (decision 0009; `shared/admin-parts.ts`): its pages, sidebar entries (in
     * "Extensions", or in a group of its own), cards on the dashboard, panels beside the entry editor and sections of
     * the Settings screen. Each a .vue file compiled like its pages. Widgets and panels show to editors who may
     * perform their `requires`, settings sections to admins only; nothing shows while the plugin is off. Not for
     * untrusted plugins, which describe their admin pages with fields instead (decision 0007).
     */
    admin?: PluginAdmin<N>
    /**
     * The origins the plugin's admin screens frame (decision 0013): the website plugin's Preview address, whose
     * /preview its theme screen shows. Read when the admin is served (at most every 10 seconds), with the system's
     * context made for the plugin (its settings), so a changed setting needs no restart; only `http(s)://host[:port]`
     * origins count. Added to the admin's `frame-src` while the plugin is on.
     */
    adminFrames?: (ctx: ServiceContext) => Promise<readonly string[]>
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
    // A json field's check runs when an entry is saved, never on settings (decision 0005).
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

/*
 * The admin's parts of a plugin (decision 0009): checked like every part of the manifest (decision 0004), all at
 * once and before anything loads. Nothing is registered on the server: the admin reads the parts (development
 * plugins' at build time, server packages' from the API). Untrusted plugins may not have this part (its admin places' capability is trusted plugins' only):
 * they describe their admin pages with fields (decision 0007), and admin slots for them would need a decision of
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
    const { name } = plugin
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    const collections = new Set([...builtinCollections.map(collection => collection.slug as string), ...own])
    for (const page of admin.pages ?? []) {
      const problem = adminPathProblem(`admin page "${page.path}"`, page.path, 'page', name)
      if (problem) problems.push(problem)
      // A route's name is the router's key: one without the plugin's name could replace a route of the admin's own.
      if (page.name !== undefined && page.name !== name && !page.name.startsWith(`${name}-`)) {
        problems.push(`admin page "${page.path}": its name "${page.name}" must be "${name}" or start with "${name}-", so it never replaces a route of the admin`)
      }
    }
    problems.push(...repeatProblems('page name', (admin.pages ?? []).flatMap(page => (page.name === undefined ? [] : [page.name]))))
    for (const entry of sidebarEntriesOf(admin)) {
      for (const problem of [adminPathProblem(`sidebar entry "${entry.label}"`, entry.to, 'link', name), entry.badge ? adminPathProblem(`the badge of sidebar entry "${entry.label}"`, entry.badge, 'badge', name) : null]) {
        if (problem) problems.push(problem)
      }
      const problem = requiresProblem(plugin, `sidebar entry "${entry.label}"`, entry.requires, collections)
      if (problem) problems.push(problem)
    }
    for (const widget of admin.widgets ?? []) {
      const problem = requiresProblem(plugin, `widget "${widget.id}"`, widget.requires, collections)
      if (problem) problems.push(problem)
    }
    for (const panel of admin.panels ?? []) {
      const problem = requiresProblem(plugin, `panel "${panel.id}"`, panel.requires, collections)
      if (problem) problems.push(problem)
      for (const slug of panel.collections) {
        if (!collections.has(slug)) problems.push(`panel "${panel.id}": "${slug}" is not one of core's collections or the plugin's own`)
      }
      problems.push(...repeatProblems(`collection of panel "${panel.id}"`, panel.collections))
    }
    problems.push(...repeatProblems('widget', (admin.widgets ?? []).map(widget => widget.id)))
    problems.push(...repeatProblems('panel', (admin.panels ?? []).map(panel => panel.id)))
    problems.push(...repeatProblems('settings section', (admin.settings ?? []).map(section => section.id)))
  },
  // Where it shows besides its pages (decision 0009), under the adminPlaces entry: for information only.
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
