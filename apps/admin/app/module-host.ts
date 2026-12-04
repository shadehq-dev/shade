import { ADMIN_HOST_GLOBAL, slugify } from '@shadestack/core/schema'
import * as Vue from 'vue'
import { components } from '#build/shade-plugin-components.mjs'
import ModuleScope from '~/components/module/ModuleScope.vue'

/*
 * The host for server packages' admin pages (roadmap 15.3). A page compiled by `shade-module build` brings no Vue,
 * components or composables of its own: it reads them from this global, set before the admin imports a page
 * (useModulePackages). The names in `imports` are exactly ADMIN_HOST_IMPORTS (shared/admin-host.ts in core);
 * module-host.test.ts checks that.
 */

const loaded = new Map<string, Vue.Component>()

/** `u-button` and `UButton` → `UButton`. */
const pascal = (name: string) => name.replace(/(^|-)(\w)/g, (_, _dash, letter: string) => letter.toUpperCase())

/**
 * Components by name, as a page's template asks for them: the admin's own (Nuxt UI's, SHADE's), loaded the first time
 * one is used; anything else as Vue would resolve it (RouterLink, components the page registered itself).
 */
function resolveComponent(name: string, maybeSelfReference?: boolean): Vue.Component | string {
  const key = pascal(name)
  const load = components[key]
  if (!load) return Vue.resolveComponent(name, maybeSelfReference)
  if (!loaded.has(key)) loaded.set(key, Vue.defineAsyncComponent(load))
  return loaded.get(key)!
}

/**
 * Nuxt UI's `useOverlay` for a module's screens: an overlay the module creates opens at the admin's root, outside the
 * module's markup, so its component is wrapped in the module's scope (ModuleScope, decision 0012) and its package's
 * stylesheet still applies to it. Outside a module's markup it is Nuxt UI's own.
 */
function useModuleOverlay(): ReturnType<typeof useOverlay> {
  const overlay = useOverlay()
  const plugin = Vue.inject(PLUGIN_SCOPE_KEY, null)?.value
  if (!plugin) return overlay
  const scoped = (component: Vue.Component) => Vue.markRaw(Vue.defineComponent({
    name: 'ModuleOverlay',
    inheritAttrs: false,
    setup: (_props, { attrs, slots }) => () => Vue.h(ModuleScope, { plugin }, () => Vue.h(component, attrs, slots))
  }))
  return { ...overlay, create: ((component: Vue.Component, options?: unknown) => overlay.create(scoped(component) as never, options as never)) as typeof overlay.create }
}

/** Puts the host on the global, once. */
export function installModuleHost(): void {
  const host = globalThis as Record<string, unknown>
  if (host[ADMIN_HOST_GLOBAL]) return
  host[ADMIN_HOST_GLOBAL] = {
    vue: Vue,
    resolveComponent,
    imports: {
      // Nuxt, Nuxt UI, i18n, VueUse
      $fetch,
      createError,
      // A compiler macro in Nuxt's own pages; a compiled page's meta comes from its manifest instead.
      definePageMeta: () => {},
      navigateTo,
      refDebounced,
      useAsyncData,
      useColorMode,
      useEventListener,
      useFetch,
      useHead,
      useI18n,
      useNuxtApp,
      useOverlay: useModuleOverlay,
      useRoute,
      useRouter,
      useSeoMeta,
      useState,
      useToast,
      // SHADE
      apiErrorMessage,
      apiErrorOf,
      apiFormErrors,
      formatDate,
      serverMessage,
      slugify,
      timeAgo,
      useApiAction,
      useApiList,
      useCan,
      useConfirm,
      useConfirmedAction,
      useCopy,
      useLabel,
      useLanguages,
      useMedia,
      useInstalledModuleSwitch,
      useSecondFactor,
      useSession,
      useSettingsForm,
      useUnsavedGuard,
      phoneLine,
      usePhone,
      wideOnly
    }
  }
}
