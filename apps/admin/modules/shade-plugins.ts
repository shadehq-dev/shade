import type {} from '@nuxtjs/i18n'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { addTemplate, addTypeTemplate, defineNuxtModule, extendPages } from 'nuxt/kit'
import { ADMIN_LOCALES } from './shade-features'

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
 * Build-time half of the plugin loader (the runtime half is `useModules()` on the server):
 * - mounts each plugin's admin pages,
 * - exposes sidebar entries and permission declarations to the SPA through public runtime config
 *   (plain data only — plugin manifests import server code and must not reach the browser bundle).
 */
export default defineNuxtModule({
  meta: { name: 'shade-plugins' },
  async setup(_options, nuxt) {
    // The catalog imports server code (tables, services); only plain data from it reaches the browser.
    const { PLUGINS: catalog } = await import('@shadecms/shade/plugins/catalog')
    // Development mode (decision 0044): the dev server also loads the plugin folders in SHADE_DEV_PLUGINS (from the
    // repository's .env), replacing catalog plugins of the same name. A build never does.
    const { devPluginFolders, loadDevPlugins, withDevPlugins } = await import('@shadecms/shade/plugins')
    const repoRoot = resolve(nuxt.options.rootDir, '../..')
    const dev = nuxt.options.dev ? await loadDevPlugins(devPluginFolders(process.env.SHADE_DEV_PLUGINS ?? '', repoRoot)) : []
    const { plugins, dirs } = withDevPlugins(catalog, dev)
    // Manifest paths are relative to the plugin's folder: `shade/plugins/<name>/`, or the folder it was loaded from.
    const pluginsDir = resolve(nuxt.options.rootDir, '../../shade/plugins')
    const dirOf = (pluginName: string) => dirs[pluginName] ?? resolve(pluginsDir, pluginName)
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

    nuxt.options.runtimeConfig.public.pluginSidebar = sidebar
    // Every plugin of the catalog; which are on comes from the API at run time (usePluginSwitch).
    nuxt.options.runtimeConfig.public.pluginNames = plugins.map(plugin => plugin.name)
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
