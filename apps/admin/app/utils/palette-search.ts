import type { CommandPaletteGroup } from '@nuxt/ui'
import { shallowRef } from 'vue'
import { SEARCH_SOURCE_LIMIT, SEARCH_SOURCE_TIMEOUT_MS, searchItemsOf, type PluginSearchItem } from '@shadestack/core/schema'

/** The fewest characters a search source is asked for. */
export const SEARCH_MIN_LENGTH = 2

/** A plugin's search source, as usePluginContributions gives it (its route relative to the plugin's routes). */
export interface PluginSearchSourceItem {
  plugin: string
  id: string
  label: string
  icon: string
  requires: string
  route: string
}

/**
 * A source of the admin's search (decision 0012 point 12): core's entries and contacts, or a plugin's (`admin.search`),
 * with the API address it is asked at (`?q=`).
 */
export interface SearchSource {
  /** Unique among all sources: `core:<id>` or `<plugin>:<id>`. */
  key: string
  /** The plugin it is of, or null for core's: its items may only open that plugin's pages. */
  plugin: string | null
  /** A translation key, or a plugin's plain text. */
  label: string
  icon: string
  requires?: string
  url: string
  /** Core's: the feature it belongs to, left out while that feature is switched off. */
  feature?: string
  /** Contacts answer their list, not search items: they are read as such. */
  contacts?: true
}

/** Core's sources: the entries as they are being edited, and the contacts by address. */
const CORE_SOURCES: SearchSource[] = [
  { key: 'core:entries', plugin: null, label: 'app.search.entries', icon: 'i-lucide-file-text', requires: 'content.read', url: '/api/search/entries', feature: 'search' },
  { key: 'core:contacts', plugin: null, label: 'app.nav.contacts', icon: 'i-lucide-contact-round', requires: 'private.read', url: '/api/contacts', contacts: true }
]

/**
 * Every source this team member's search asks: core's and those of the plugins that are on, each only for whoever may
 * perform its `requires`, a core one left out while its feature is switched off.
 */
export function searchSourcesOf(
  plugins: readonly PluginSearchSourceItem[],
  enabled: readonly string[] | null,
  offFeatures: readonly string[],
  can: (action: string) => boolean
): SearchSource[] {
  return [
    ...CORE_SOURCES.filter(source => !(source.feature && offFeatures.includes(source.feature))),
    ...plugins
      .filter(source => enabled?.includes(source.plugin))
      .map(source => ({
        key: `${source.plugin}:${source.id}`,
        plugin: source.plugin,
        label: source.label,
        icon: source.icon,
        requires: source.requires,
        url: `/api/plugins/${source.plugin}${source.route}`
      }))
  ].filter(source => !source.requires || can(source.requires))
}

/** Asks for JSON at a URL with a query, given up on when `signal` aborts. */
export type SearchFetch = (url: string, query: Record<string, string | number>, signal: AbortSignal) => Promise<unknown>

/** The contacts' list, as `GET /api/contacts` answers it. */
interface ContactList {
  items?: { id: string, email: string }[]
}

/** What asking one source came to: its items, or why there are none to show. */
export type SearchSourceAnswer = PluginSearchItem[] | 'late' | 'failed' | 'stopped'

/**
 * What one source finds for `q`, at most `SEARCH_SOURCE_LIMIT`: `late` when it answers after `timeout` (left out),
 * `stopped` when `stop` aborts first (a newer search took its place), `failed` when it answers with an error.
 */
export async function readSearchSource(source: SearchSource, q: string, fetch: SearchFetch, stop?: AbortSignal, timeout = SEARCH_SOURCE_TIMEOUT_MS): Promise<SearchSourceAnswer> {
  const late = AbortSignal.timeout(timeout)
  const signal = stop ? AbortSignal.any([stop, late]) : late
  try {
    if (source.contacts) {
      const list = await fetch(source.url, { search: q, perPage: SEARCH_SOURCE_LIMIT }, signal) as ContactList | null
      return (list?.items ?? []).slice(0, SEARCH_SOURCE_LIMIT).map(contact => ({ id: contact.id, title: contact.email, to: `/contacts/${encodeURIComponent(contact.id)}` }))
    }
    return searchItemsOf(await fetch(source.url, { q }, signal), source.plugin)
  } catch {
    if (stop?.aborted) return 'stopped'
    return late.aborted ? 'late' : 'failed'
  }
}

/** Each source's items by its key, or `failed`; a late source has none. */
export type SearchRead = Record<string, PluginSearchItem[] | 'failed'>

/**
 * Reads every source for what is typed: each source's result is shown as soon as it answers, never waiting for a slow
 * one. Each search has its own signal (`read`'s `stop`), aborted when the term changes or a newer search starts, so an
 * older search's requests stop and nothing of it is shown. Less than `SEARCH_MIN_LENGTH` characters asks nothing.
 * `pending` counts the sources still asked.
 */
export function searchReader(read: (source: SearchSource, q: string, stop: AbortSignal) => Promise<SearchSourceAnswer>) {
  const results = shallowRef<SearchRead>({})
  const pending = shallowRef(0)
  let run = new AbortController()
  /** What was found for an earlier term goes at once, and its requests stop, before the new one is asked (the palette shows it unfiltered). */
  function clear(): void {
    run.abort()
    run = new AbortController()
    results.value = {}
    pending.value = 0
  }
  async function search(sources: readonly SearchSource[], term: string): Promise<void> {
    clear()
    const { signal } = run
    const q = term.trim()
    if (q.length < SEARCH_MIN_LENGTH) return
    pending.value = sources.length
    await Promise.all(sources.map(async (source) => {
      const found = await read(source, q, signal)
      if (signal.aborted) return
      pending.value -= 1
      if (found !== 'late' && found !== 'stopped') results.value = { ...results.value, [source.key]: found }
    }))
  }
  return { results, pending, search, clear }
}

/**
 * The palette's groups of what was found: one per source that found something, in the sources' order, filtered already
 * (the palette's own filter leaves them as they are); a source that failed is one line saying so.
 */
export function searchResultGroups(sources: readonly SearchSource[], results: SearchRead, texts: { name: (label: string) => string, failed: (name: string) => string }): CommandPaletteGroup[] {
  return sources.flatMap((source) => {
    const found = results[source.key]
    if (!found || (found !== 'failed' && !found.length)) return []
    const name = texts.name(source.label)
    const items = found === 'failed'
      ? [{ label: texts.failed(name), icon: 'i-lucide-circle-alert', disabled: true }]
      : found.map(item => ({ label: item.title, suffix: item.detail, icon: source.icon, to: item.to }))
    return [{ id: `found-${source.key}`, label: name, ignoreFilter: true, items }]
  })
}
