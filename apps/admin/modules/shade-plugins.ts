import type {} from '@nuxtjs/i18n'
import { dirname, join, relative, resolve } from 'node:path'
import { defineNuxtModule, extendPages } from 'nuxt/kit'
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
    const { PLUGINS: plugins } = await import('@shadecms/shade/plugins/catalog')
    // Manifest paths are relative to the plugin's folder, `shade/plugins/<name>/`.
    const pluginsDir = resolve(nuxt.options.rootDir, '../../shade/plugins')
    const pageFile = (pluginName: string, file: string) => resolve(pluginsDir, pluginName, file)

    nuxt.hook('i18n:registerModule', (register) => {
      for (const plugin of plugins) {
        if (!plugin.admin?.locales) continue
        register({ langDir: resolve(pluginsDir, plugin.name, plugin.admin.locales), locales: ADMIN_LOCALES.map(code => ({ code, file: `${code}.json` })) })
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

    nuxt.options.runtimeConfig.public.pluginSidebar = sidebar
    // Every plugin of the catalog; which are on comes from the API at run time (usePluginSwitch).
    nuxt.options.runtimeConfig.public.pluginNames = plugins.map(plugin => plugin.name)
    // Collection definitions are plain data, so plugin collections can reach the SPA like the content model.
    nuxt.options.runtimeConfig.public.pluginCollections = JSON.parse(JSON.stringify(plugins.flatMap(plugin => plugin.collections ?? [])))
    nuxt.options.runtimeConfig.public.pluginPermissions = permissions
  }
})
