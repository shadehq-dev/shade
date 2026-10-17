/*
 * Admin screens of installed plugin packages (decision 0044, roadmap 15.3). `shade-plugin build` compiles a plugin's
 * admin pages into ES modules that bring no Vue, Nuxt UI or composables of their own: they take the admin's, from a
 * global the admin sets before it imports a page (the "host"). A page is written like a page of a SHADE feature: the
 * names below are used without importing them (as Nuxt's auto-imports), and `vue` may be imported as usual.
 */

/** The global the admin puts its host on: `{ vue, imports, resolveComponent }`. */
export const ADMIN_HOST_GLOBAL = '__shadeAdmin'

/**
 * Vue's names a page may use without importing them (the rest of Vue only through `import … from 'vue'`).
 * `resolveComponent` is the host's: it finds the admin's components by name (for render functions, table cells).
 */
export const ADMIN_VUE_IMPORTS = [
  'computed', 'defineAsyncComponent', 'defineComponent', 'h', 'inject', 'isRef', 'markRaw', 'nextTick', 'onActivated',
  'onBeforeMount', 'onBeforeUnmount', 'onDeactivated', 'onMounted', 'onUnmounted', 'provide', 'reactive', 'readonly',
  'ref', 'resolveComponent', 'shallowRef', 'toRef', 'toRefs', 'toValue', 'unref', 'useAttrs', 'useId', 'useSlots',
  'useTemplateRef', 'watch', 'watchEffect'
] as const

/**
 * The admin's own names a page may use without importing them: Nuxt's and Nuxt UI's composables, and SHADE's
 * (permissions, confirmations, API errors, the session, languages, media). The admin provides exactly these
 * (apps/admin/app/utils/plugin-host.ts); a test checks both lists match.
 */
export const ADMIN_HOST_IMPORTS = [
  // Nuxt, Nuxt UI, i18n, VueUse
  '$fetch', 'createError', 'definePageMeta', 'navigateTo', 'refDebounced', 'useAsyncData', 'useColorMode', 'useEventListener', 'useFetch',
  'useHead', 'useI18n', 'useNuxtApp', 'useOverlay', 'useRoute', 'useRouter', 'useSeoMeta', 'useState', 'useToast',
  // SHADE
  'apiErrorMessage', 'apiErrorOf', 'apiFormErrors', 'formatDate', 'slugify', 'timeAgo', 'useCan', 'useConfirm', 'useLabel',
  'useLanguages', 'useMedia', 'usePluginSwitch', 'useSession', 'useUnsavedGuard'
] as const

/** Where a compiled admin page lives in a package: `admin/Orders.vue` → `admin-dist/admin/Orders.mjs`. */
export function adminModulePath(pageFile: string): string {
  return `admin-dist/${pageFile.replace(/^\.\//, '').replace(/\.vue$/, '')}.mjs`
}

/** The package's stylesheet: its Tailwind classes and its pages' own styles. */
export const ADMIN_STYLE_PATH = 'admin-dist/style.css'

/** What the admin needs of an installed package to show its screens: read at start from the API. */
export interface PluginPackageAdmin {
  name: string
  version: string
  /** Pages to add to the router; `module` is the URL of the compiled page. */
  pages: { path: string, name: string, module: string }[]
  sidebar: { label: string, icon: string, to: string, requires: string, badge?: string }[]
  permissions: { actions: string[], grants: Record<string, string[]> } | null
  /** Its collections' definitions (plain data, as the content model has them): screens like any collection's. */
  collections: unknown[]
  /** Its admin texts per language (`admin.locales`), merged into the admin's. */
  messages: Record<string, unknown>
  /**
   * Per language, the translations of its definitions' English texts (`labels.<language>.json`) and of the fixed
   * error messages its server code sends (`errors.<language>.json`): English → that language.
   */
  labels: Record<string, Record<string, string>>
  errors: Record<string, Record<string, string>>
  /** URL of its stylesheet, or null without one. */
  style: string | null
}

/** A package's site part, for the site build: the files of its `site/` and `shared/` folders. */
export interface PluginPackageSite {
  name: string
  version: string
  files: Record<string, string>
}
