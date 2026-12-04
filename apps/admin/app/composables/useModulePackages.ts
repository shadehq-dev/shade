import type { CollectionConfig } from '@shadestack/core/collections'
import { registerCollectionActions } from '@shadestack/core/module-permissions'
import { registerActions } from '@shadestack/core/permissions'
import type { Action, ModulePackageAdmin } from '@shadestack/core/schema'

/**
 * The server packages' admin screens (decision 0011, roadmap 15.3), read from the API once signed in:
 * their pages join the router (compiled modules, imported when opened), their actions `useCan()`, their texts the
 * admin's, their stylesheets the page. What else they bring (sidebar entries, collections, widgets…) is read through
 * useModuleContributions, with the development modules built into the admin (modules/shade-installed-modules.ts).
 */
export function useModulePackages() {
  const packages = useState<ModulePackageAdmin[] | null>(STATE_KEYS.modulePackages, () => null)
  const nuxtApp = useNuxtApp()
  const router = useRouter()

  function mergeMessages(list: ModulePackageAdmin[], locale: string) {
    for (const pkg of list) {
      const messages = pkg.messages[locale]
      if (messages && typeof messages === 'object') nuxtApp.$i18n.mergeLocaleMessage(locale, messages as Record<string, unknown>)
    }
  }

  /**
   * Reads the packages and mounts their screens, once. Returns whether pages were added, so a navigation that found
   * no page can try again.
   */
  async function load(): Promise<boolean> {
    if (packages.value) return false
    const list = await $fetch<ModulePackageAdmin[]>('/api/packages/packages/admin')
    packages.value = list
    if (!list.length) return false

    const { installModuleHost } = await import('~/module-host')
    installModuleHost()
    for (const pkg of list) {
      if (pkg.permissions) registerActions(pkg.name, pkg.permissions.actions as never, pkg.permissions.grants as Record<string, Action[]> as never)
      // Its collections' `collections.<slug>.<verb>` actions, as for every collection, the package's own.
      if (pkg.collections.length) registerCollectionActions((pkg.collections as CollectionConfig[]).map(collection => ({ ...collection, plugin: pkg.name })))
      if (pkg.style && !document.querySelector(`link[data-plugin-package="${pkg.name}"]`)) {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = pkg.style
        link.dataset.modulePackage = pkg.name
        document.head.append(link)
      }
      for (const page of pkg.pages) {
        // A name the router knows is a route of the admin's own (or an earlier page): adding it would replace that route.
        if (router.hasRoute(page.name)) continue
        // `meta.plugin`: not found while the module is off, like SHADE's own modules' pages (auth.global.ts). A
        // full-screen page has its own layout (layouts/full-screen.vue).
        router.addRoute({
          path: page.path,
          name: page.name,
          meta: { plugin: pkg.name, ...(page.fullScreen ? { layout: 'full-screen' } : {}) },
          component: () => import(/* @vite-ignore */ page.module).then((module: { default: unknown }) => module.default as never)
        })
      }
    }
    for (const locale of nuxtApp.$i18n.availableLocales) mergeMessages(list, locale)
    for (const pkg of list) {
      addModuleTexts('labels', pkg.labels)
      addModuleTexts('errors', pkg.errors)
    }
    // Their actions are refused while they are off, like other modules' (useInstalledModuleSwitch).
    const plugins = useInstalledModuleSwitch()
    if (plugins.enabled.value) await plugins.reload().catch(() => null)
    // A language loaded later (the editor switches) gets them too.
    nuxtApp.hook('i18n:localeSwitched', ({ newLocale }) => mergeMessages(list, newLocale))
    return list.some(pkg => pkg.pages.length > 0)
  }

  return { packages, load }
}
