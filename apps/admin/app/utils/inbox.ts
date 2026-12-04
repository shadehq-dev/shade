import { shallowRef } from 'vue'
import type { ModuleInboxItem } from '@shadestack/core/schema'
import type { AdminInboxSource } from './admin-nav'
import type { InboxSource, InboxSourceView } from './build-admin-nav'

/** A module's source of the Inbox, as useModuleContributions gives it (paths relative to the module's routes). */
export interface ModuleInboxSourceItem {
  plugin: string
  id: string
  label: string
  icon: string
  requires: string
  count: string
  items: string
  to: string
}

/**
 * Every source of the Inbox (decision 0012 point 12): core features' and those of the modules that are on, with the
 * API addresses of their counts and items. A module that is off, or while the switch is not read yet, brings none.
 */
export function inboxSourcesOf(core: readonly AdminInboxSource[], plugins: readonly ModuleInboxSourceItem[], enabled: readonly string[] | null): InboxSource[] {
  return [
    ...core.map(source => ({
      key: `core:${source.id}`,
      plugin: null,
      label: source.label,
      icon: source.icon,
      ...(source.requires ? { requires: source.requires } : {}),
      count: source.count,
      items: source.items,
      to: source.to,
      ...(source.feature ? { feature: source.feature } : {})
    })),
    ...plugins
      .filter(source => enabled?.includes(source.plugin))
      .map(source => ({
        key: `${source.plugin}:${source.id}`,
        plugin: source.plugin,
        label: source.label,
        icon: source.icon,
        requires: source.requires,
        count: `/api/packages/${source.plugin}${source.count}`,
        items: `/api/packages/${source.plugin}${source.items}`,
        to: source.to
      }))
  ]
}

/** Each source's items by its key, or `failed`; null while they are read. */
export type InboxRead = Record<string, ModuleInboxItem[] | 'failed'> | null

/**
 * Reads every source's items, all at once: `items` is null while reading, again on every reload (a retry, or other
 * sources), and an older read that ends after a newer one is dropped.
 */
export function inboxReader(read: (source: InboxSource) => Promise<ModuleInboxItem[]>) {
  const items = shallowRef<InboxRead>(null)
  let current = 0
  async function load(sources: readonly InboxSource[]): Promise<void> {
    const run = ++current
    items.value = null
    const results = await Promise.all(sources.map(source => read(source).catch(() => 'failed' as const)))
    if (run !== current) return
    items.value = Object.fromEntries(sources.map((source, index) => [source.key, results[index]!]))
  }
  return { items, load }
}

/** One row of the Inbox: an item with the source it is from. */
export interface InboxRow extends ModuleInboxItem {
  key: string
  source: InboxSourceView
}

/** What the Inbox screen shows: the rows of the chosen source (or all), the sources that failed, and its state. */
export interface InboxView {
  state: 'loading' | 'empty' | 'list' | 'failed'
  rows: InboxRow[]
  failed: InboxSourceView[]
}

/**
 * The Inbox's rows, newest first by the moment each item names (`at` may carry any offset, so it is compared as a time,
 * not as text), and the screen's state.
 */
export function inboxView(sources: readonly InboxSourceView[], items: InboxRead, chosen: string | null): InboxView {
  if (items === null) return { state: 'loading', rows: [], failed: [] }
  const shown = sources.filter(source => !chosen || source.key === chosen)
  const rows = shown
    .flatMap((source) => {
      const read = items[source.key]
      return Array.isArray(read) ? read.map(item => ({ ...item, key: `${source.key}:${item.id}`, source })) : []
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const failed = shown.filter(source => items[source.key] === 'failed')
  return { state: rows.length ? 'list' : failed.length ? 'failed' : 'empty', rows, failed }
}
