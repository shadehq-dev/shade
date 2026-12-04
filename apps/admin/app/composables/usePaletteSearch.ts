import type { Ref } from 'vue'
import type { Action } from '@shadestack/core/schema'
import { readSearchSource, searchReader, searchResultGroups, searchSourcesOf } from '~/utils/palette-search'

/** How long the palette waits after the last key before it asks the sources. */
const SEARCH_DEBOUNCE_MS = 250

/**
 * What the search palette (Ctrl+K) finds for what is typed (decision 0012 point 12): core's entries and contacts and
 * the modules' search sources (`admin.search`) this team member may ask, each its own group, shown as it answers; a
 * source that answers late is left out, one that fails is one line.
 */
export function usePaletteSearch(term: Ref<string>) {
  const { search: moduleSources } = useModuleContributions()
  const installedModuleSwitch = useInstalledModuleSwitch()
  const can = useCan()
  const { t, te } = useI18n()
  const sources = computed(() => searchSourcesOf(moduleSources.value, installedModuleSwitch.enabled.value, installedModuleSwitch.offModules.value, action => can(action as Action)))
  const { results, pending, search, clear } = searchReader((source, q, stop) => readSearchSource(source, q, (url, query, signal) => $fetch<unknown>(url, { query, signal }), stop))
  watch(term, clear)
  watchDebounced(term, value => void search(sources.value, value), { debounce: SEARCH_DEBOUNCE_MS })
  const groups = computed(() => searchResultGroups(sources.value, results.value, {
    name: label => (te(label) ? t(label) : label),
    failed: name => t('app.search.failed', { source: name })
  }))
  return { groups, loading: computed(() => pending.value > 0) }
}
