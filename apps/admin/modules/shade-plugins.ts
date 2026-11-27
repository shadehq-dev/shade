import type {} from '@nuxtjs/i18n'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { addTemplate, defineNuxtModule, extendPages } from 'nuxt/kit'
import type { Nuxt } from 'nuxt/schema'
import { adminFilesOf, adminPartsView, sidebarEntriesOf, sidebarGroupOf } from '@shadestack/core/schema'
import type { NavSection } from '@shadestack/core/collections'
import type { PluginEntryColumnView, PluginEntrySlotView, PluginInboxSourceView, PluginSearchSourceView, PluginWidgetView } from '@shadestack/core/schema'
import { cachedPlugin, DEV_PLUGINS_CACHE_VERSION, filesToStamp, installRecord, readDevPluginsCache, stampsOf, writeDevPluginsCache, type CachedDevPlugin } from './shade-plugins/dev-plugins-cache.ts'
import { ADMIN_LOCALES } from './shade-features.ts'

/**
 * Nuxt UI components that need a package Nuxt UI leaves optional (UChart: @tanstack/charts since 4.12). The plugin host
 * imports every component, so one whose package is not installed would break the admin's build: it is left out.
 */
const OPTIONAL_PACKAGES: Record<string, string> = { UChart: '@tanstack/charts' }

/** Whether the optional package `name` needs is installed where its file would import it from. */
function optionalPackageInstalled(name: string, file: string): boolean {
  const pkg = OPTIONAL_PACKAGES[name]
  if (!pkg) return true
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules', pkg, 'package.json'))) return true
  }
  return false
}

export interface ClientPluginSidebarEntry {
  plugin: string
  /** The plugin's own sidebar group (decision 0012); without one, the entry is under the plugin's title. */
  group?: { label: string, icon: string } | null
  /** The main sidebar (`work`, the default) or the settings area. */
  area?: 'work' | 'settings'
  /** The main sidebar's section it is listed in; without one, under the plugin's title or group after the sections. */
  section?: NavSection
  label: string
  icon: string
  to: string
  requires: string
  /** Full API path of the badge endpoint, e.g. `/api/plugins/my-plugin/messages/unread-count`. */
  badge?: string
  /** More words search finds it by: translation keys or plain text. */
  keywords?: string[]
}

/**
 * A development plugin's dashboard widgets, entry panels, contact panels and settings sections (decision 0012), as plain data; their
 * components are in `#build/shade-dev-plugin-parts.mjs`, by `<plugin>/<kind>/<id>`.
 */
export interface ClientPluginParts {
  plugin: string
  widgets: Omit<PluginWidgetView, 'module'>[]
  panels: { id: string, label: string, requires: string, collections: string[] }[]
  contactPanels: { id: string, label: string, requires: string }[]
  organisationPanels: { id: string, label: string, requires: string }[]
  settings: { id: string, label: string }[]
  /** Buttons on every collection's list, each a link to a page of the plugin (experimental). */
  listActions: { label: string, icon: string, to: string }[]
  /** The entry editor's actions and chips and the entry list's columns (E4; experimental). */
  entryActions: Omit<PluginEntrySlotView, 'module'>[]
  entryChips: Omit<PluginEntrySlotView, 'module'>[]
  entryColumns: PluginEntryColumnView[]
  /** What waits for the editor, in the Inbox: its routes are the plugin's own paths. */
  inbox?: PluginInboxSourceView[]
  /** What the admin's search finds in the plugin: its routes are the plugin's own paths. */
  search?: PluginSearchSourceView[]
}

/** A development plugin's collections, as plain data. */
export interface ClientPluginCollections {
  plugin: string
  collections: unknown[]
}

export interface ClientPluginPermissions {
  plugin: string
  /** Each action with its classes (decision 0010 point 4). */
  actions: Record<string, string[]>
  grants: Record<string, string[]>
}

/**
 * Plugins in the admin's build:
 * - development mode only: the plugin folders of SHADE_DEV_PLUGINS, their pages, texts, sidebar entries and group,
 *   dashboard widgets, entry panels and settings sections (decision 0012), permissions and collections through public
 *   runtime config (plain data only — plugin manifests import server code and must
 *   not reach the browser bundle); server packages' come from the API at runtime (usePluginPackages);
 * - always: the map of the admin's components that server packages' compiled pages use.
 */
export default defineNuxtModule({
  meta: { name: 'shade-plugins' },
  async setup(_options, nuxt) {
    // Development mode (decision 0011): the dev server builds the plugin folders in SHADE_DEV_PLUGINS (from the
    // repository's .env) into the admin, so a change shows at once. A build never does: server packages' screens
    // load at runtime (usePluginPackages). Manifests import server code; only plain data from them reaches the browser.
    // That data is kept between starts while no file the plugins' load ran has changed (devPlugins below).
    const repoRoot = resolve(nuxt.options.rootDir, '../..')
    // `nuxt typecheck` (prepare) loads them too, so their screens are type-checked with the app (the SHADE workspace's
    // `pnpm typecheck` names its plugins).
    const forTypes = !nuxt.options.dev && nuxt.options._prepare
    const dev = nuxt.options.dev || forTypes ? await devPlugins(process.env.SHADE_DEV_PLUGINS ?? '', repoRoot, nuxt.options.rootDir) : []
    const plugins = new DevPlugins(dev)

    writeTailwindSources(nuxt.options.rootDir, dev)
    mountPagesAndTexts(nuxt, plugins)
    const parts = mountParts(plugins)
    includeAdminFilesInTypes(nuxt, plugins)
    addPluginComponents()

    // For types the runtime config stays as in a build: its types are generated from these values, not the plugins'.
    if (forTypes) return
    const config = nuxt.options.runtimeConfig.public
    config.pluginSidebar = sidebarOf(plugins.manifests)
    config.pluginParts = parts
    // Collection definitions are plain data, so plugin collections can reach the SPA like the content model.
    // By plugin: a server package of the same name replaces them (usePluginContributions).
    config.pluginCollections = JSON.parse(JSON.stringify(plugins.manifests.map(plugin => ({ plugin: plugin.name, collections: plugin.collections ?? [] })))) as unknown[]
    config.pluginPermissions = permissionsOf(plugins.manifests)
    config.pluginTexts = pluginTextsOf(plugins)
  }
})

/** The development plugins' manifests (plain data) and where each one's folder is; manifest paths are relative to it. */
class DevPlugins {
  readonly manifests: CachedDevPlugin['plugin'][]
  private readonly dirs: Record<string, string>

  constructor(dev: CachedDevPlugin[]) {
    this.manifests = dev.map(({ plugin }) => plugin)
    this.dirs = Object.fromEntries(dev.map(({ plugin, dir }) => [plugin.name, dir]))
  }

  dirOf(pluginName: string): string {
    return this.dirs[pluginName]!
  }

  pageFile(pluginName: string, file: string): string {
    return resolve(this.dirOf(pluginName), file)
  }
}

/**
 * Their CSS classes: main.css imports this file, which names the folders' admin parts for Tailwind (empty when there
 * are none). Written on every start; ignored by git.
 */
function writeTailwindSources(rootDir: string, dev: CachedDevPlugin[]): void {
  const sourcesFile = resolve(rootDir, 'app/assets/css/dev-plugins.css')
  const sources = dev.map(({ dir }) => `@source "${relative(dirname(sourcesFile), join(dir, 'admin')).split(sep).join('/')}";`)
  writeFileSync(sourcesFile, sources.map(source => `${source}\n`).join(''))
}

/** Their admin texts (a folder per plugin) and pages. */
function mountPagesAndTexts(nuxt: Nuxt, plugins: DevPlugins): void {
  nuxt.hook('i18n:registerModule', (register) => {
    for (const plugin of plugins.manifests) {
      if (!plugin.admin?.locales) continue
      register({ langDir: resolve(plugins.dirOf(plugin.name), plugin.admin.locales), locales: ADMIN_LOCALES.map(code => ({ code, file: `${code}.json` })) })
    }
  })

  extendPages((pages) => {
    for (const plugin of plugins.manifests) {
      for (const page of plugin.admin?.pages ?? []) {
        // `meta.plugin`: the admin's middleware answers 404 while the plugin is off. A full-screen page has its own layout.
        pages.push({ path: page.path, file: plugins.pageFile(plugin.name, page.file), name: page.name ?? `${plugin.name}${page.path.replaceAll('/', '-')}`, meta: { plugin: plugin.name, ...(page.fullScreen ? { layout: 'full-screen' } : {}) } })
      }
    }
  })
}

function sidebarOf(plugins: CachedDevPlugin['plugin'][]): ClientPluginSidebarEntry[] {
  return plugins.flatMap(plugin =>
    sidebarEntriesOf(plugin.admin).map(entry => ({
      plugin: plugin.name,
      group: sidebarGroupOf(plugin.admin),
      label: entry.label,
      icon: entry.icon,
      to: entry.to,
      requires: entry.requires,
      ...(entry.badge ? { badge: `/api/plugins/${plugin.name}${entry.badge}` } : {}),
      ...(entry.area ? { area: entry.area } : {}),
      ...(entry.section ? { section: entry.section } : {}),
      ...(entry.keywords?.length ? { keywords: entry.keywords } : {})
    }))
  )
}

function permissionsOf(plugins: CachedDevPlugin['plugin'][]): ClientPluginPermissions[] {
  return plugins
    .filter(plugin => plugin.permissions)
    .map(plugin => ({
      plugin: plugin.name,
      actions: Object.fromEntries(Object.entries(plugin.permissions!.actions).map(([action, classes]) => [action, [...classes]])),
      grants: Object.fromEntries(Object.entries(plugin.permissions!.grants ?? {}).map(([role, list]) => [role, [...(list ?? [])]]))
    }))
}

/**
 * Their dashboard widgets, entry panels and settings sections (decision 0012): plain data through the runtime config
 * (returned), their components through a template the admin imports them from, each the first time it is shown.
 */
function mountParts(plugins: DevPlugins): ClientPluginParts[] {
  const parts: ClientPluginParts[] = plugins.manifests.filter(plugin => plugin.admin?.widgets?.length || plugin.admin?.panels?.length || plugin.admin?.contactPanels?.length || plugin.admin?.organisationPanels?.length || plugin.admin?.settings?.length || plugin.admin?.listActions?.length || plugin.admin?.entryActions?.length || plugin.admin?.entryChips?.length || plugin.admin?.entryColumns?.length || plugin.admin?.inbox?.length || plugin.admin?.search?.length).map((plugin) => {
    const view = adminPartsView(plugin.admin, file => file, true)
    return {
      plugin: plugin.name,
      widgets: view.widgets.map(({ module: _module, ...widget }) => widget),
      panels: view.panels.map(({ module: _module, ...panel }) => panel),
      contactPanels: view.contactPanels.map(({ module: _module, ...panel }) => panel),
      organisationPanels: view.organisationPanels.map(({ module: _module, ...panel }) => panel),
      settings: view.settings.map(({ module: _module, ...section }) => section),
      listActions: view.listActions,
      entryActions: view.entryActions.map(({ module: _module, ...slot }) => slot),
      entryChips: view.entryChips.map(({ module: _module, ...slot }) => slot),
      entryColumns: view.entryColumns,
      inbox: view.inbox,
      search: view.search
    }
  })
  addTemplate({
    filename: 'shade-dev-plugin-parts.mjs',
    getContents: () => {
      const entries = plugins.manifests.flatMap(plugin => (['widget', 'panel', 'contact-panel', 'organisation-panel', 'settings', 'entry-action', 'entry-chip'] as const).flatMap((kind) => {
        const list = { 'widget': plugin.admin?.widgets, 'panel': plugin.admin?.panels, 'contact-panel': plugin.admin?.contactPanels, 'organisation-panel': plugin.admin?.organisationPanels, 'settings': plugin.admin?.settings, 'entry-action': plugin.admin?.entryActions, 'entry-chip': plugin.admin?.entryChips }[kind]
        return (list ?? []).map(part => `  ${JSON.stringify(`${plugin.name}/${kind}/${part.id}`)}: () => import(${JSON.stringify(plugins.pageFile(plugin.name, part.file))}).then(m => m.default),`)
      }))
      return ['export const parts = {', ...entries, '}', ''].join('\n')
    }
  })
  // Its types beside it: `#build/*` maps to the build folder, so TypeScript reads the module's own declaration file
  // (a `declare module` for the name is never used).
  addTemplate({
    filename: 'shade-dev-plugin-parts.d.mts',
    write: true,
    getContents: () => 'export const parts: Record<string, () => Promise<import(\'vue\').Component>>\n'
  })
  return parts
}

/** Typecheck plugin admin pages together with the app (`nuxt typecheck`), and their other screen parts. */
function includeAdminFilesInTypes(nuxt: Nuxt, plugins: DevPlugins): void {
  const adminDirs = [...new Set(plugins.manifests.flatMap(plugin => adminFilesOf(plugin.admin).map(file => dirname(plugins.pageFile(plugin.name, file)))))]
  // vue-tsc's code for a template imports `vue` from the .vue file's own folder. A plugin folder has no `vue` of its
  // own (the admin brings it) and Nuxt maps none, as the app depends on it: unresolved, every plugin template would be
  // typed as `any` and go unchecked. The admin's `vue` for them too.
  const vueDir = relative(nuxt.options.buildDir, dirname(createRequire(join(nuxt.options.rootDir, 'package.json')).resolve('vue/package.json'))).split(sep).join('/')
  nuxt.hook('prepare:types', ({ tsConfig }) => {
    tsConfig.include ??= []
    for (const dir of adminDirs) tsConfig.include.push(join(relative(nuxt.options.buildDir, dir), '**/*'))
    if (!adminDirs.length) return
    tsConfig.compilerOptions ??= {}
    tsConfig.compilerOptions.paths ??= {}
    tsConfig.compilerOptions.paths.vue = [vueDir]
    tsConfig.compilerOptions.paths['vue/*'] = [`${vueDir}/*`]
  })
}

/**
 * Server packages' pages (roadmap 15.3) are compiled apart and name the components they use; the admin finds them
 * here, each loaded the first time a page uses it (app/plugin-host.ts). Every component the admin knows: Nuxt UI's,
 * SHADE's features', Nuxt's own. The one of highest priority wins a name, as in Nuxt.
 */
function addPluginComponents(): void {
  addTemplate({
    filename: 'shade-plugin-components.mjs',
    getContents: ({ app }) => {
      const byName = new Map<string, (typeof app.components)[number]>()
      for (const component of [...app.components].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))) {
        if (component.mode === 'server' || component.island || byName.has(component.pascalName)) continue
        if (!optionalPackageInstalled(component.pascalName, component.filePath)) continue
        byName.set(component.pascalName, component)
      }
      const entries = [...byName.values()].map(component =>
        `  ${JSON.stringify(component.pascalName)}: () => import(${JSON.stringify(component.filePath)}).then(m => m[${JSON.stringify(component.export)}]),`)
      return ['export const components = {', ...entries, '}', ''].join('\n')
    }
  })
  // Its types beside it, as for `shade-dev-plugin-parts.mjs`.
  addTemplate({
    filename: 'shade-plugin-components.d.mts',
    write: true,
    getContents: () => 'export const components: Record<string, () => Promise<import(\'vue\').Component>>\n'
  })
}

/**
 * Their translations of their definitions' texts and error messages: `labels.<language>.json` and
 * `errors.<language>.json` next to their admin texts (app/utils/plugin-texts.ts).
 */
function pluginTextsOf(plugins: DevPlugins): Record<'labels' | 'errors', Record<string, Record<string, string>>> {
  const pluginTexts: Record<'labels' | 'errors', Record<string, Record<string, string>>> = { labels: {}, errors: {} }
  for (const plugin of plugins.manifests) {
    if (!plugin.admin?.locales) continue
    for (const kind of ['labels', 'errors'] as const) {
      for (const code of ADMIN_LOCALES) {
        const file = resolve(plugins.dirOf(plugin.name), plugin.admin.locales, `${kind}.${code}.json`)
        if (existsSync(file)) pluginTexts[kind][code] = { ...pluginTexts[kind][code], ...JSON.parse(readFileSync(file, 'utf8')) as Record<string, string> }
      }
    }
  }
  return pluginTexts
}

/**
 * The plain data of the plugin folders in SHADE_DEV_PLUGINS. Loading them imports each `plugin.ts` and with it core's
 * server code, seconds; so what they gave is kept (`node_modules/.cache`) with the size and time of change of every
 * file that load ran, and the next start takes it from there while none of those changed. Without folders, nothing.
 */
async function devPlugins(setting: string, repoRoot: string, rootDir: string): Promise<CachedDevPlugin[]> {
  if (!setting.split(',').some(part => part.trim())) return []
  const cacheFile = resolve(rootDir, 'node_modules/.cache/shade-admin/dev-plugins.json')
  const key = JSON.stringify([repoRoot, setting])
  const cached = readDevPluginsCache(cacheFile, key)
  if (cached) return cached
  const { devPluginFolders, loadDevPlugins } = await import('@shadestack/core/plugins')
  const loaded = await loadDevPlugins(devPluginFolders(setting, repoRoot))
  const plugins: CachedDevPlugin[] = loaded.map(({ plugin, dir }) => cachedPlugin(plugin, dir))
  const files = filesToStamp(Object.keys(createRequire(import.meta.url).cache), loaded.map(({ dir }) => join(dir, 'plugin.ts')), installRecord(rootDir))
  if (files) writeDevPluginsCache(cacheFile, { version: DEV_PLUGINS_CACHE_VERSION, setting: key, files: stampsOf(files), plugins })
  return plugins
}
