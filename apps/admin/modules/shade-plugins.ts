import type {} from '@nuxtjs/i18n'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { addTemplate, addTypeTemplate, defineNuxtModule, extendPages } from 'nuxt/kit'
import { ADMIN_LOCALES } from './shade-features'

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
  label: string
  icon: string
  to: string
  requires: string
  /** Full API path of the badge endpoint, e.g. `/api/plugins/my-plugin/messages/unread-count`. */
  badge?: string
}

export interface ClientPluginPermissions {
  plugin: string
  actions: string[]
  grants: Record<string, string[]>
}

/**
 * Plugins in the admin's build:
 * - development mode only: the plugin folders of SHADE_DEV_PLUGINS, their pages, texts, sidebar entries, permissions
 *   and collections through public runtime config (plain data only — plugin manifests import server code and must
 *   not reach the browser bundle); installed packages' come from the API at runtime (usePluginPackages);
 * - always: the map of the admin's components that installed packages' compiled pages use.
 */
export default defineNuxtModule({
  meta: { name: 'shade-plugins' },
  async setup(_options, nuxt) {
    // Development mode (decision 0044): the dev server builds the plugin folders in SHADE_DEV_PLUGINS (from the
    // repository's .env) into the admin, so a change shows at once. A build never does: installed packages' screens
    // load at runtime (usePluginPackages). Manifests import server code; only plain data from them reaches the browser.
    const { devPluginFolders, loadDevPlugins } = await import('@shadecms/shade/plugins')
    const repoRoot = resolve(nuxt.options.rootDir, '../..')
    // `nuxt typecheck` (prepare) loads them too, so their screens are type-checked with the app (the SHADE workspace's
    // `pnpm typecheck` names its plugins).
    const forTypes = !nuxt.options.dev && nuxt.options._prepare
    const dev = nuxt.options.dev || forTypes ? await loadDevPlugins(devPluginFolders(process.env.SHADE_DEV_PLUGINS ?? '', repoRoot)) : []
    const plugins = dev.map(({ plugin }) => plugin)
    const dirs = Object.fromEntries(dev.map(({ plugin, dir }) => [plugin.name, dir]))
    // Manifest paths are relative to the plugin's folder.
    const dirOf = (pluginName: string) => dirs[pluginName]!
    const pageFile = (pluginName: string, file: string) => resolve(dirOf(pluginName), file)

    // Their CSS classes: main.css imports this file, which names the folders' admin parts for Tailwind (empty when
    // there are none). Written on every start; ignored by git.
    const sourcesFile = resolve(nuxt.options.rootDir, 'app/assets/css/dev-plugins.css')
    const sources = dev.map(({ dir }) => `@source "${relative(dirname(sourcesFile), join(dir, 'admin')).split(sep).join('/')}";`)
    writeFileSync(sourcesFile, sources.map(source => `${source}\n`).join(''))

    nuxt.hook('i18n:registerModule', (register) => {
      for (const plugin of plugins) {
        if (!plugin.admin?.locales) continue
        register({ langDir: resolve(dirOf(plugin.name), plugin.admin.locales), locales: ADMIN_LOCALES.map(code => ({ code, file: `${code}.json` })) })
      }
    })

    extendPages((pages) => {
      for (const plugin of plugins) {
        for (const page of plugin.admin?.pages ?? []) {
          // `meta.plugin`: the admin's middleware answers 404 while the plugin is off.
          pages.push({ path: page.path, file: pageFile(plugin.name, page.file), name: page.name ?? `${plugin.name}${page.path.replaceAll('/', '-')}`, meta: { plugin: plugin.name } })
        }
      }
    })

    const sidebar: ClientPluginSidebarEntry[] = plugins.flatMap(plugin =>
      (plugin.admin?.sidebar ?? []).map(entry => ({
        plugin: plugin.name,
        label: entry.label,
        icon: entry.icon,
        to: entry.to,
        requires: entry.requires,
        ...(entry.badge ? { badge: `/api/plugins/${plugin.name}${entry.badge}` } : {})
      }))
    )

    const permissions: ClientPluginPermissions[] = plugins
      .filter(plugin => plugin.permissions)
      .map(plugin => ({
        plugin: plugin.name,
        actions: [...plugin.permissions!.actions],
        grants: Object.fromEntries(Object.entries(plugin.permissions!.grants ?? {}).map(([role, list]) => [role, [...(list ?? [])]]))
      }))

    // Typecheck plugin admin pages together with the app (`nuxt typecheck`).
    const adminDirs = [...new Set(plugins.flatMap(plugin => (plugin.admin?.pages ?? []).map(page => dirname(pageFile(plugin.name, page.file)))))]
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.include ??= []
      for (const dir of adminDirs) tsConfig.include.push(join(relative(nuxt.options.buildDir, dir), '**/*'))
    })

    // Installed packages' pages (roadmap 15.3) are compiled apart and name the components they use; the admin finds them
    // here, each loaded the first time a page uses it (app/plugin-host.ts). Every component the admin knows: Nuxt UI's,
    // SHADE's features', Nuxt's own. The one of highest priority wins a name, as in Nuxt.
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
    addTypeTemplate({
      filename: 'types/shade-plugin-components.d.ts',
      getContents: () => [
        'declare module \'#build/shade-plugin-components.mjs\' {',
        '  export const components: Record<string, () => Promise<import(\'vue\').Component>>',
        '}',
        ''
      ].join('\n')
    })

    // For types the runtime config stays as in a build: its types are generated from these values, not the plugins'.
    if (forTypes) return
    nuxt.options.runtimeConfig.public.pluginSidebar = sidebar
    // Collection definitions are plain data, so plugin collections can reach the SPA like the content model.
    nuxt.options.runtimeConfig.public.pluginCollections = JSON.parse(JSON.stringify(plugins.flatMap(plugin => plugin.collections ?? [])))
    nuxt.options.runtimeConfig.public.pluginPermissions = permissions
    // Their translations of their definitions' texts and error messages: `labels.<language>.json` and
    // `errors.<language>.json` next to their admin texts (app/utils/plugin-texts.ts).
    const pluginTexts: Record<'labels' | 'errors', Record<string, Record<string, string>>> = { labels: {}, errors: {} }
    for (const plugin of plugins) {
      if (!plugin.admin?.locales) continue
      for (const kind of ['labels', 'errors'] as const) {
        for (const code of ADMIN_LOCALES) {
          const file = resolve(dirOf(plugin.name), plugin.admin.locales, `${kind}.${code}.json`)
          if (existsSync(file)) pluginTexts[kind][code] = { ...pluginTexts[kind][code], ...JSON.parse(readFileSync(file, 'utf8')) as Record<string, string> }
        }
      }
    }
    nuxt.options.runtimeConfig.public.pluginTexts = pluginTexts
  }
})
