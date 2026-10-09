import type {} from '@nuxtjs/i18n'
import { dirname, join, relative, resolve } from 'node:path'
import { defineNuxtModule, extendPages } from 'nuxt/kit'
import { ADMIN_LOCALES } from './shade-features'
import type { ShadeConfig } from '@shadecms/shade/modules'

export interface ClientModuleSidebarEntry {
  module: string
  label: string
  icon: string
  to: string
  requires: string
  /** Full API path of the badge endpoint, e.g. `/api/modules/contact-form/submissions/unread-count`. */
  badge?: string
}

export interface ClientModulePermissions {
  module: string
  actions: string[]
  grants: Record<string, string[]>
}

/**
 * Build-time half of the module loader (the runtime half is `useModules()` on the server):
 * - mounts each module's admin pages,
 * - exposes sidebar entries and permission declarations to the SPA through public runtime config
 *   (plain data only — module manifests import server code and must not reach the browser bundle).
 */
export default defineNuxtModule({
  meta: { name: 'shade-modules' },
  async setup(_options, nuxt) {
    const { default: config } = await import('@shadecms/config/modules') as { default: ShadeConfig }
    // Manifest paths are relative to the module's folder, `modules/<name>/` in the repository.
    const modulesDir = resolve(nuxt.options.rootDir, '../../modules')
    const pageFile = (moduleName: string, file: string) => resolve(modulesDir, moduleName, file)

    nuxt.hook('i18n:registerModule', (register) => {
      for (const module of config.modules) {
        if (!module.admin?.locales) continue
        register({ langDir: resolve(modulesDir, module.name, module.admin.locales), locales: ADMIN_LOCALES.map(code => ({ code, file: `${code}.json` })) })
      }
    })

    extendPages((pages) => {
      for (const module of config.modules) {
        for (const page of module.admin?.pages ?? []) {
          pages.push({ path: page.path, file: pageFile(module.name, page.file), name: page.name ?? `${module.name}${page.path.replaceAll('/', '-')}` })
        }
      }
    })

    const sidebar: ClientModuleSidebarEntry[] = config.modules.flatMap(module =>
      (module.admin?.sidebar ?? []).map(entry => ({
        module: module.name,
        label: entry.label,
        icon: entry.icon,
        to: entry.to,
        requires: entry.requires,
        ...(entry.badge ? { badge: `/api/modules/${module.name}${entry.badge}` } : {})
      }))
    )

    const permissions: ClientModulePermissions[] = config.modules
      .filter(module => module.permissions)
      .map(module => ({
        module: module.name,
        actions: [...module.permissions!.actions],
        grants: Object.fromEntries(Object.entries(module.permissions!.grants ?? {}).map(([role, list]) => [role, [...(list ?? [])]]))
      }))

    // Typecheck module admin pages together with the app (`nuxt typecheck`).
    const adminDirs = [...new Set(config.modules.flatMap(module => (module.admin?.pages ?? []).map(page => dirname(pageFile(module.name, page.file)))))]
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.include ??= []
      for (const dir of adminDirs) tsConfig.include.push(join(relative(nuxt.options.buildDir, dir), '**/*'))
    })

    nuxt.options.runtimeConfig.public.moduleSidebar = sidebar
    // Collection definitions are plain data, so module collections can reach the SPA like the content model.
    nuxt.options.runtimeConfig.public.moduleCollections = JSON.parse(JSON.stringify(config.modules.flatMap(module => module.collections ?? [])))
    nuxt.options.runtimeConfig.public.modulePermissions = permissions
  }
})
