import type { ActionClass } from '../../../../kernel/actions.ts'
import type { NavSection } from '../../../content/entries/shared/index.ts'
import type { ModuleDashPartsView } from './dash-parts.ts'

/*
 * Admin screens of server packages (decision 0011, roadmap 15.3). `shade-module build` compiles a module's
 * admin pages into ES modules that bring no Vue, Nuxt UI or composables of their own: they take the admin's, from a
 * global the admin sets before it imports a page (the "host"). A page is written like a page of a SHADE feature: the
 * names below are used without importing them (as Nuxt's auto-imports), and `vue` may be imported as usual.
 */

/** The global the admin puts its host on: `{ vue, imports, resolveComponent }`. */
export const DASH_HOST_GLOBAL = '__shadeDash'

/**
 * Vue's names a page may use without importing them (the rest of Vue only through `import … from 'vue'`).
 * `resolveComponent` is the host's: it finds the admin's components by name (for render functions, table cells).
 */
export const DASH_VUE_IMPORTS = [
  'computed', 'defineAsyncComponent', 'defineComponent', 'h', 'inject', 'isRef', 'markRaw', 'nextTick', 'onActivated',
  'onBeforeMount', 'onBeforeUnmount', 'onDeactivated', 'onMounted', 'onUnmounted', 'provide', 'reactive', 'readonly',
  'ref', 'resolveComponent', 'shallowRef', 'toRef', 'toRefs', 'toValue', 'unref', 'useAttrs', 'useId', 'useSlots',
  'useTemplateRef', 'watch', 'watchEffect'
] as const

/**
 * The admin's own names a page may use without importing them: Nuxt's and Nuxt UI's composables, and SHADE's
 * (permissions, confirmations, API errors, the session, languages, media). The admin provides exactly these
 * (apps/dash/app/utils/plugin-host.ts); a test checks both lists match.
 */
export const DASH_HOST_IMPORTS = [
  // Nuxt, Nuxt UI, i18n, VueUse
  '$fetch', 'createError', 'definePageMeta', 'navigateTo', 'refDebounced', 'useAsyncData', 'useColorMode', 'useEventListener', 'useFetch',
  'useHead', 'useI18n', 'useNuxtApp', 'useOverlay', 'useRoute', 'useRouter', 'useSeoMeta', 'useState', 'useToast',
  // SHADE
  'apiErrorMessage', 'apiErrorOf', 'apiFormErrors', 'formatDate', 'serverMessage', 'slugify', 'timeAgo', 'useApiAction', 'useApiList', 'useCan', 'useConfirm',
  'useConfirmedAction', 'useCopy', 'useLabel', 'useLanguages', 'useMedia', 'useInstalledModuleSwitch', 'useSecondFactor', 'useSession', 'useSettingsForm', 'useUnsavedGuard',
  // A list's table on a phone (apps/dash/app/utils/list-columns.ts, composables/usePhone.ts)
  'phoneLine', 'usePhone', 'wideOnly'
] as const

/**
 * The admin's components a module's screens build their forms with (decision 0012), by name in a template as in a
 * feature's own screen (`<FieldForm :fields="fields" v-model="values" />`), so they don't copy them. Part of the SDK's
 * promise, like the names above: the admin provides each of them (`apps/dash/test/app/module-host.test.ts`).
 * - `FieldForm`: a form from a list of field descriptors (`fields`, `v-model`, `issues` from a VALIDATION answer, with
 *   `issuePrefix` stripped from their paths, `disabled`); every field through `FieldRenderer`;
 * - `FieldRenderer`: one field with its label, help and the server's message for it (`field`, `v-model`, `path`);
 * - the field editors themselves, one per field kind (`FieldText`, `FieldSelect`, …: `field`, `v-model`), which
 *   `FieldRenderer` picks by the field's kind;
 * - `DashFormGrid`: the fields or cards of a form or settings page in columns of at least 22rem that fill the page (a
 *   card or group stays whole in one column; `form-grid-wide` on an item spans the row), so a module's page follows the
 *   admin's page width rule (decision 0012 point 12);
 * - `DashTopBar`: the top bar every admin screen starts with (`title`, the screen's one heading; its own actions in the
 *   `right` slot), which adds where the screen is, search, what waits and the site, the same on every screen;
 * - `RelativeTime`: how long ago a moment was, for lists (`value`: an ISO time), with the exact moment on hover in the
 *   site's time zone;
 * - the list parts (`apps/dash/app/components/list`): `ListEmpty` (what an empty list says, with actions in the default
 *   slot), `ListError` (a list that could not be loaded, with a retry), `ListLoading` (a spinner that says so),
 *   `ListPager` (right-aligned pagination, only when there is more than one page) and `ListFilters` (the search field
 *   and filter chips above a list);
 * - `AlertBanner` (a message that is not a list's error: a saved change, a warning, a note; `tone` sets the colour and
 *   icon, `dismissible` adds a close button) and `DataTable` (a table with its loading, error, empty and pager states
 *   wired together, so a list screen is one component instead of five);
 * - the admin patterns (plan admin-patterns, decision 0012 point 16), built from Nuxt UI and the theme only, experimental
 *   until a second screen uses each (`apps/dash/app/components/patterns`, shown in the gallery): `PageHeader` (a
 *   page's title, lead, actions and note), `StatCard` in a `StatRow` (a figure with its change on the period before),
 *   `RankList` (ranked values with a bar behind each), `BarChart` (bars with a text summary and a table), `CopyField`
 *   (a value to copy, optionally masked), `SectionLabel` (the mono, uppercase label), `SettingRow` (a switch with its
 *   label and one line of help; every toggle field is drawn as one), `ConnectionCard` (an outside service: connected
 *   or not, its account, the data it receives, connect and disconnect), `StatusBadge` (a state in a dot and a word),
 *   `ListDetail` (a list with its selected item beside it, or as a sheet), `Timeline` (what happened, when, by whom)
 *   and `KeyValue` (label and value rows); `ContactPanelList` (what a module keeps about one person on the People
 *   screen: its records with their states, a line for the rest and the way to the module's screen); `ModuleEntrySlots`
 *   (other modules' entry actions or chips for an entry, batch E4: the website editor shows them in its header). The contract
 *   (module-sdk/contract.json) says which are still experimental.
 */
export const DASH_HOST_COMPONENTS = [
  'DashFormGrid', 'DashTopBar', 'EntityForm', 'EntityList', 'FieldForm', 'FieldRenderer', 'RelativeTime',
  'ListEmpty', 'ListError', 'ListLoading', 'ListPager', 'ListFilters',
  'AlertBanner', 'DataTable',
  'BarChart', 'ConnectionCard', 'ContactPanelList', 'CopyField', 'KeyValue', 'ListDetail', 'PageHeader', 'ModuleEntrySlots', 'RankList', 'SectionLabel', 'SettingRow', 'StatCard', 'StatRow',
  'StatusBadge', 'Timeline',
  'FieldDate', 'FieldEmails', 'FieldFile', 'FieldGroup', 'FieldImage', 'FieldJson', 'FieldLink', 'FieldMoney', 'FieldNumber', 'FieldRelation', 'FieldRepeater',
  'FieldRichText', 'FieldSelect', 'FieldText', 'FieldTextarea', 'FieldToggle'
] as const

/** Where a compiled admin page lives in a package: `dash/Orders.vue` → `dash-dist/dash/Orders.mjs`. */
export function dashModulePath(pageFile: string): string {
  return `dash-dist/${pageFile.replace(/^\.\//, '').replace(/\.vue$/, '')}.mjs`
}

/** The package's stylesheet: its Tailwind classes and its pages' own styles. */
export const DASH_STYLE_PATH = 'dash-dist/style.css'

/**
 * The attribute on the element around a module's own markup in the admin (decision 0012): its pages, widgets, panels
 * and settings sections, and the container its overlays open in (`modulePortalId`). Every style rule of a package's
 * stylesheet matches inside it only (`shade-module build` puts each under `:where([data-shade-module="<name>"])`). What
 * cannot be scoped applies to the whole admin, so the build allows only names that cannot clash with the admin's: a
 * module's own `@keyframes`, `@property` and `@font-face` family names start with `<name>-` (Tailwind's, the same as
 * the admin's, excepted), and `@scope`, `@import` and other global at-rules are refused (`module-sdk/tools/scope-css.ts`).
 * That keeps a package's mistakes off the admin's own screens; a module's code, which runs in the admin, can still add
 * styles of its own at runtime (decision 0012, "What this is not").
 */
export const MODULE_ROOT_ATTRIBUTE = 'data-shade-module'

/** The id of the container at the end of the page where a module's modals, menus and popovers open. */
export const modulePortalId = (plugin: string) => `shade-module-portal-${plugin}`

/**
 * What the admin needs of a server package to show its screens: read at start from the API. Its places on the
 * dashboard, in the entry editor and on Settings, and its sidebar group, are `ModuleDashPartsView`'s (decision 0012).
 */
export interface ModulePackageDash extends ModuleDashPartsView {
  name: string
  version: string
  /** Pages to add to the router; `module` is the URL of the compiled page. */
  pages: { path: string, name: string, module: string, fullScreen?: boolean }[]
  sidebar: { label: string, icon: string, to: string, requires: string, badge?: string, area?: 'work' | 'settings', section?: NavSection, keywords?: string[] }[]
  permissions: { actions: Record<string, ActionClass[]>, grants: Record<string, string[]> } | null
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
export interface ModulePackageSite {
  name: string
  version: string
  files: Record<string, string>
}
