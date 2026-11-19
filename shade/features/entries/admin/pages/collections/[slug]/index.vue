<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { Entry, EntryFilter } from '../../../../shared/entries'
import type { FieldDescriptor } from '../../../../../../fields'
import type { Paginated } from '../../../../../../kernel/common'
import { fieldType, toCents } from '../../../../../../fields'

/**
 * Generic list screen for a collection. Singletons go straight to their edit screen.
 * - GET /api/collections/:slug with search (full-text, decision 0005 point 12), status, `where` built from the filterable list
 *   columns (select → dropdown, toggle → yes/no), sort by clicking a column header, pagination.
 * - Cells formatted per field kind (select labels, dates, toggles, links, relations by id count).
 * - Bulk publish / unpublish / delete, each respecting can(); each item is checked by the API, and those refused are
 *   counted in one message.
 * - An entry the member's role may view but not change (its entry limit, decision 0006 point 17) shows a lock.
 * - Each of the site's other languages with out-of-date text in an entry (decision 0005 point 7.1) is a badge in its first
 *   column, opening the entry in that language.
 * - Plugins' buttons (`admin.listActions`, experimental), such as the import plugin's Import and export: each opens a
 *   page of its plugin with `?collection=<slug>`.
 * - Plugins' columns (`admin.entryColumns`, E4; experimental): once per page, each column's route is asked for the
 *   page's ids (`?collection=<slug>&ids=<a,b>`) and shows each answer as a badge; a column's filter asks its route for
 *   the ids that match (`?collection=<slug>&filter=<value>`), and the list shows only those (`ids`).
 */
const { t, te, locale } = useI18n()
const route = useRoute()
const { bySlug } = useCollections()
const can = useCan()
const toast = useToast()
const undoToast = useUndoToast()
const confirm = useConfirm()
const { languages, load: loadLanguages, nameOf } = useLanguages()

const collection = computed(() => bySlug.get(String(route.params.slug)))
const { listActions, entryColumnsFor } = usePluginParts()
if (!collection.value) throw createError({ statusCode: 404, statusMessage: t('entries.errors.unknownCollection'), fatal: true })
if (collection.value.singleton) await navigateTo(`/collections/${collection.value.slug}/singleton`, { replace: true })
const slug = computed(() => collection.value!.slug)
const drafts = computed(() => collection.value?.drafts !== false)

useSeoMeta({ title: () => collection.value?.labels.plural ?? t('entries.list.fallbackTitle') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UCheckbox = resolveComponent('UCheckbox')
const UIcon = resolveComponent('UIcon')
const RelativeTime = resolveComponent('RelativeTime')
const NuxtLink = resolveComponent('NuxtLink')

// Languages are optional here: without them no entry has out-of-date text to show.
await loadLanguages().catch(() => null)
/** The badges of the languages with out-of-date text in an entry, each opening it in that language. */
function outdatedBadges(entry: Entry) {
  const codes = (entry.meta.outdatedLanguages ?? []).filter(code => languages.value?.others.some(other => other.code === code))
  return codes.map(code => h(NuxtLink, {
    'to': `/collections/${slug.value}/${entry.id}?language=${code}`,
    'aria-label': t('entries.list.outdated', { language: nameOf(code) }),
    'title': t('entries.list.outdated', { language: nameOf(code) }),
    'data-testid': 'entry-outdated-language',
    // The row's click opens the entry in the default language; this opens it in this one.
    'onClick': (event: Event) => event.stopPropagation()
  }, () => h(UBadge, { variant: 'subtle', color: 'warning', icon: 'i-lucide-clock-alert', class: 'uppercase' }, () => code)))
}

// ─── plugins' columns ────────────────────────────────────────────────────────────────────────────

const pluginColumns = entryColumnsFor(() => collection.value ? { slug: collection.value.slug, drafts: collection.value.drafts !== false } : undefined)
/** A column's badge for one entry, as its route answers it (`PluginEntryColumnValues`). */
type ColumnValue = { text: string, color?: 'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info' }
const columnKey = (column: { plugin: string, id: string }) => `${column.plugin}:${column.id}`
const columnRoute = (column: { plugin: string, route: string }) => `/api/plugins/${column.plugin}${column.route}`
const labelOf = (label: string) => (te(label) ? t(label) : label)
/** Each column's badges for the page shown, by entry id; a column whose route failed shows none. */
const columnValues = ref<Record<string, Record<string, ColumnValue>>>({})
/** The option chosen in each column's filter. */
const columnFilters = ref<Record<string, string | undefined>>({})
/** The ids the chosen filters leave (the ones every chosen filter names), or null with none chosen. */
const filterIds = ref<string[] | null>(null)
watch(columnFilters, async (chosen) => {
  let ids: string[] | null = null
  for (const column of pluginColumns.value) {
    const value = chosen[columnKey(column)]
    if (!value || value === 'any') continue
    try {
      const answer = await $fetch<{ ids: string[] }>(columnRoute(column), { query: { collection: slug.value, filter: value } })
      const found = new Set(answer.ids.slice(0, 1000))
      ids = ids === null ? [...found] : ids.filter(id => found.has(id))
    } catch (cause) {
      toast.add({ title: t('entries.list.columnFailed', { name: labelOf(column.label) }), description: apiErrorMessage(cause), color: 'error' })
    }
  }
  filterIds.value = ids
}, { deep: true })

const statusLabel = (status: Entry['meta']['status']) => status === 'published' ? t('entries.status.published') : t('entries.status.draft')

const verb = (v: 'create' | 'update' | 'publish' | 'delete') => can(`collections.${slug.value}.${v}` as never)
const canCreate = computed(() => verb('create'))

const titleField = computed(() => collection.value?.titleField ?? collection.value?.fields.find(f => f.kind === 'text')?.name)
/** The member's field rules (decision 0006 point 16): a hidden field has no column, nor a filter. */
const fieldRules = useFieldRules(slug)
const listColumns = computed(() => (collection.value?.admin?.listColumns ?? [titleField.value ?? 'id', ...(drafts.value ? ['status'] : []), 'updatedAt'])
  .filter(name => fieldRules.value[name] !== 'hidden'))
const fieldOf = (name: string): FieldDescriptor | undefined => collection.value?.fields.find(f => f.name === name)

// ─── query ───────────────────────────────────────────────────────────────────────────────────────

const search = ref('')
const debouncedSearch = refDebounced(search, 300)
const status = ref<'any' | 'draft' | 'published'>('any')
const page = ref(1)
const sort = ref<string>(collection.value.admin?.defaultSort ?? '-updatedAt')
/** Filter values per filterable list column (select and toggle fields). */
const filters = ref<Record<string, string | undefined>>({})
const rowSelection = ref<Record<string, boolean>>({})

const filterable = computed(() => listColumns.value
  .map(name => fieldOf(name))
  .filter((field): field is Extract<FieldDescriptor, { kind: 'select' | 'toggle' }> => field?.kind === 'select' || field?.kind === 'toggle'))

/** Date, number and money list columns: filtered by a range (from/to, at least/at most; money in euros). */
const ranged = computed(() => listColumns.value
  .map(name => fieldOf(name))
  .filter((field): field is Extract<FieldDescriptor, { kind: 'date' | 'number' | 'money' }> => field?.kind === 'date' || field?.kind === 'number' || field?.kind === 'money'))
const ranges = ref<Record<string, { from?: string | number | null, to?: string | number | null }>>({})
function setRange(name: string, end: 'from' | 'to', value: string | number | null | undefined) {
  ranges.value = { ...ranges.value, [name]: { ...ranges.value[name], [end]: value === '' ? null : value } }
}

const where = computed<EntryFilter | undefined>(() => {
  const out: EntryFilter = {}
  for (const field of filterable.value) {
    const value = filters.value[field.name]
    if (value === undefined || value === 'any') continue
    out[field.name] = { eq: field.kind === 'toggle' ? value === 'yes' : value }
  }
  for (const field of ranged.value) {
    const { from, to } = ranges.value[field.name] ?? {}
    const timed = field.kind === 'date' && field.time
    // Money is typed in euros and filtered in cents, as it is kept.
    const end = (value: string | number) => (field.kind === 'money' ? toCents(Number(value))! : value)
    const bounds: Record<string, string | number> = {}
    // A day with a time field means the whole day: from its start, up to its end (in the browser's time zone).
    if (from !== undefined && from !== null && from !== '') bounds.gte = timed ? new Date(`${from}T00:00:00`).toISOString() : end(from)
    if (to !== undefined && to !== null && to !== '') bounds.lte = timed ? new Date(`${to}T23:59:59.999`).toISOString() : end(to)
    if (Object.keys(bounds).length) out[field.name] = bounds as EntryFilter[string]
  }
  return Object.keys(out).length ? out : undefined
})

watch([debouncedSearch, status, where, filterIds], () => {
  page.value = 1
})

const { data, status: fetchStatus, error, refresh } = useFetch<Paginated<Entry>>(() => `/api/collections/${slug.value}`, {
  query: computed(() => ({
    page: page.value,
    sort: sort.value,
    status: status.value,
    ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}),
    ...(where.value ? { where: JSON.stringify(where.value) } : {}),
    ...(filterIds.value ? { ids: filterIds.value.join(',') } : {})
  })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

/** The plugins' columns' badges for the page shown, asked once per page and column. */
watch([() => data.value.items.map(item => item.id).join(','), pluginColumns], async ([ids]) => {
  const values: Record<string, Record<string, ColumnValue>> = {}
  await Promise.all(pluginColumns.value.map(async (column) => {
    if (!ids) return
    try {
      values[columnKey(column)] = (await $fetch<{ values?: Record<string, ColumnValue> }>(columnRoute(column), { query: { collection: slug.value, ids } })).values ?? {}
    } catch {
      // A column whose route fails shows no badges; the list itself stands.
    }
  }))
  columnValues.value = values
}, { immediate: true })
const loading = computed(() => fetchStatus.value === 'pending')

function toggleSort(key: string) {
  sort.value = sort.value === key ? `-${key}` : sort.value === `-${key}` ? key : key === 'updatedAt' ? '-updatedAt' : key
}

// ─── cells ───────────────────────────────────────────────────────────────────────────────────────

function format(field: FieldDescriptor | undefined, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (!field) return String(value)
  // A date field's value is content (an event's day), not when something happened: exact, in the admin's language.
  if (field.kind === 'date') return field.time ? formatDate(String(value)) : formatDay(String(value))
  const cell = fieldType(field).cell
  return cell ? cell(field, value, t, locale.value) : String(value)
}

const sortHeader = (label: string, key: string) => () => h(UButton, {
  color: 'neutral',
  variant: 'ghost',
  label,
  class: '-mx-2.5',
  trailingIcon: sort.value === key ? 'i-lucide-arrow-up' : sort.value === `-${key}` ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up-down',
  onClick: () => toggleSort(key)
})

/** The first list column also shows the languages with out-of-date text (decision 0005 point 7.1). */
function withOutdated(index: number, column: TableColumn<Entry>): TableColumn<Entry> {
  if (index > 0 || !('cell' in column) || typeof column.cell !== 'function') return column
  const cell = column.cell
  return {
    ...column,
    cell: (context) => {
      const badges = outdatedBadges(context.row.original)
      return badges.length ? h('div', { class: 'flex flex-wrap items-center gap-1.5' }, [cell(context), ...badges]) : cell(context)
    }
  }
}

const columns = computed<TableColumn<Entry>[]>(() => [
  {
    id: 'select',
    header: ({ table }) => h(UCheckbox, {
      'modelValue': table.getIsSomePageRowsSelected() ? 'indeterminate' : table.getIsAllPageRowsSelected(),
      'onUpdate:modelValue': (value: boolean | 'indeterminate') => table.toggleAllPageRowsSelected(!!value),
      'aria-label': t('entries.list.selectAll')
    }),
    cell: ({ row }) => h('div', { class: 'flex items-center gap-1.5' }, [
      h(UCheckbox, {
        'modelValue': row.getIsSelected(),
        'onUpdate:modelValue': (value: boolean | 'indeterminate') => row.toggleSelected(!!value),
        'aria-label': t('entries.list.selectRow'),
        'onClick': (event: Event) => event.stopPropagation()
      }),
      // Viewed, not changed: the role's entry limit leaves it out (decision 0006 point 17).
      row.original.meta.limited
        ? h(UIcon, { 'name': 'i-lucide-lock', 'class': 'size-4 text-dimmed', 'role': 'img', 'aria-label': t('entries.list.limited'), 'title': t('entries.list.limited'), 'data-testid': 'entry-limited' })
        : null
    ])
  },
  ...listColumns.value.map((name): TableColumn<Entry> => {
    if (name === 'status') {
      return {
        id: 'status',
        header: t('entries.list.columns.status'),
        cell: ({ row }) => h('div', { class: 'flex items-center gap-1.5' }, [
          h(UBadge, { variant: 'subtle', color: row.original.meta.status === 'published' ? 'success' : 'neutral', class: 'capitalize' }, () => statusLabel(row.original.meta.status)),
          row.original.meta.status === 'published' && row.original.meta.hasUnpublishedChanges
            ? h(UBadge, { variant: 'outline', color: 'warning' }, () => t('entries.list.changes'))
            : null
        ])
      }
    }
    if (name === 'updatedAt' || name === 'createdAt' || name === 'publishedAt') {
      const label = name === 'updatedAt' ? t('entries.list.columns.updated') : name === 'createdAt' ? t('entries.list.columns.created') : t('entries.list.columns.published')
      return {
        id: name,
        header: sortHeader(label, name),
        cell: ({ row }) => {
          const value = row.original.meta[name]
          return value ? h(RelativeTime, { value }) : '—'
        }
      }
    }
    const field = fieldOf(name)
    const isTitle = name === titleField.value
    return {
      id: name,
      header: field && fieldType(field).scalar ? sortHeader(field.label, name) : field?.label ?? name,
      cell: ({ row }) => {
        const text = format(field, row.original.data[name])
        // The title is a link, so a row opens by keyboard too (the row's click opens it by mouse).
        return isTitle
          ? h(resolveComponent('NuxtLink'), { to: `/collections/${collection.value?.slug}/${row.original.id}`, class: 'font-medium text-highlighted hover:underline' }, () => text === '—' ? t('entries.list.untitled') : text)
          : text
      }
    }
  }).map((column, index) => withOutdated(index, column)),
  ...pluginColumns.value.map((column): TableColumn<Entry> => ({
    id: `plugin-${columnKey(column)}`,
    header: labelOf(column.label),
    cell: ({ row }) => {
      const value = columnValues.value[columnKey(column)]?.[row.original.id]
      return value ? h(UBadge, { 'variant': 'subtle', 'color': value.color ?? 'neutral', 'data-testid': `entry-column-${column.plugin}-${column.id}` }, () => value.text) : '—'
    }
  }))
])

// ─── bulk actions ────────────────────────────────────────────────────────────────────────────────

const selected = computed(() => data.value.items.filter(item => rowSelection.value[item.id]))
const label = (count: number) => t('entries.list.count', {
  count,
  singular: collection.value!.labels.singular.toLowerCase(),
  plural: collection.value!.labels.plural.toLowerCase()
}, count)

/** Plain `string` (not a template literal type), so Nuxt's typed-route inference stays shallow. */
const entryUrl = (id: string, action = ''): string => `/api/collections/${slug.value}/${id}${action}`
const post = (url: string, body?: object) => $fetch<unknown>(url, { method: 'POST', ...(body ? { body } : {}) })

type BulkKind = 'publish' | 'unpublish' | 'delete'
const bulkFailed = (kind: BulkKind) => kind === 'publish' ? t('entries.list.bulk.publish.failed') : kind === 'unpublish' ? t('entries.list.bulk.unpublish.failed') : t('entries.list.bulk.delete.failed')
const bulkDone = (kind: BulkKind, count: number) => {
  const params = { label: label(count) }
  return kind === 'publish' ? t('entries.list.bulk.publish.done', params) : kind === 'unpublish' ? t('entries.list.bulk.unpublish.done', params) : t('entries.list.bulk.delete.done', params)
}

/**
 * Runs `action` on each item, each checked by the API on its own; those refused are counted in one message, with the
 * first reason. With `undo`, the toast of what was done has Undo, which runs it on those.
 */
async function bulk(kind: BulkKind, items: Entry[], action: (entry: Entry) => Promise<unknown>, undo?: (entry: Entry) => Promise<unknown>) {
  const done: Entry[] = []
  const refused: unknown[] = []
  for (const item of items) {
    try {
      await action(item)
      done.push(item)
    } catch (error) {
      refused.push(error)
    }
  }
  if (refused.length) {
    const count = t('entries.list.bulk.refused', { count: refused.length }, refused.length)
    toast.add({ title: bulkFailed(kind), description: `${count}: ${apiErrorMessage(refused[0])}`, color: 'error' })
  }
  if (done.length && undo) {
    undoToast(bulkDone(kind, done.length), async () => {
      try {
        for (const item of done) await undo(item)
      } catch (error) {
        toast.add({ title: t('entries.list.bulk.delete.restoreFailed'), description: apiErrorMessage(error), color: 'error' })
      }
      await refresh()
    })
  } else if (done.length) {
    toast.add({ title: bulkDone(kind, done.length), color: done.length === items.length ? 'success' : 'warning' })
  }
  rowSelection.value = {}
  await refresh()
}

const bulkActions = computed<DropdownMenuItem[]>(() => [
  ...(drafts.value
    ? [
        {
          label: t('entries.actions.publish'),
          icon: 'i-lucide-upload',
          disabled: !verb('publish'),
          onSelect: () => bulk('publish', selected.value, entry => post(entryUrl(entry.id, '/publish'), {}))
        },
        {
          label: t('entries.actions.unpublish'),
          icon: 'i-lucide-eye-off',
          disabled: !verb('publish'),
          onSelect: async () => {
            const items = selected.value.filter(item => item.meta.status === 'published')
            if (items.length && await confirm({ title: t('entries.list.bulk.unpublish.confirm', { label: label(items.length) }), confirmLabel: t('entries.actions.unpublish'), danger: true })) {
              await bulk('unpublish', items, entry => post(entryUrl(entry.id, '/unpublish')))
            }
          }
        },
        { type: 'separator' as const }
      ]
    : []),
  {
    label: t('common.actions.delete'),
    icon: 'i-lucide-trash',
    color: 'error',
    disabled: !verb('delete'),
    // They go to the trash at once (decision 0005 point 14): Undo in the toast puts them back.
    onSelect: async () => {
      await bulk('delete', selected.value, entry => $fetch<unknown>(entryUrl(entry.id), { method: 'DELETE' }), entry => $fetch<unknown>(`/api/trash/entries/${slug.value}/${entry.id}/restore`, { method: 'POST' }))
    }
  }
])

const statusItems = computed(() => [
  { label: t('entries.list.filters.anyStatus'), value: 'any' },
  { label: t('entries.list.filters.published'), value: 'published' },
  { label: t('entries.list.filters.draft'), value: 'draft' }
])
const filterItems = (field: FieldDescriptor) => [
  { label: t('entries.list.filters.any', { name: field.label.toLowerCase() }), value: 'any' },
  ...(field.kind === 'select'
    ? field.options.map(option => ({ label: option.label, value: option.value }))
    : [{ label: t('entries.values.yes'), value: 'yes' }, { label: t('entries.values.no'), value: 'no' }])
]
const columnFilterItems = (column: { label: string, filter: { label: string, options: { value: string, label: string }[] } | null }) => [
  { label: t('entries.list.filters.any', { name: labelOf(column.label).toLowerCase() }), value: 'any' },
  ...(column.filter?.options ?? []).map(option => ({ label: labelOf(option.label), value: option.value }))
]
const hasQuery = computed(() => !!debouncedSearch.value || status.value !== 'any' || !!where.value || !!filterIds.value)
</script>

<template>
  <UDashboardPanel :id="`collection-${collection?.slug}`">
    <template #header>
      <UDashboardNavbar :title="collection?.labels.plural">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-for="action in listActions"
            :key="`${action.plugin}:${action.to}`"
            :label="te(action.label) ? t(action.label) : action.label"
            :icon="action.icon"
            color="neutral"
            variant="outline"
            :to="{ path: action.to, query: { collection: collection?.slug } }"
            :data-testid="`list-action-${action.plugin}`"
          />
          <UButton
            v-if="canCreate"
            :label="t('entries.list.new', { name: collection?.labels.singular.toLowerCase() })"
            icon="i-lucide-plus"
            :to="`/collections/${collection?.slug}/new`"
          />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="titleField ? t('entries.list.search') : t('entries.list.searchUnavailable')"
            :aria-label="titleField ? t('entries.list.search') : t('entries.list.searchUnavailable')"
            :disabled="!titleField"
            class="-ms-1 max-w-sm"
          />
          <USelect
            v-if="drafts"
            v-model="status"
            :items="statusItems"
            value-key="value"
            :aria-label="t('entries.list.columns.status')"
            class="min-w-32"
          />
          <USelect
            v-for="field in filterable"
            :key="field.name"
            :model-value="filters[field.name] ?? 'any'"
            :items="filterItems(field)"
            value-key="value"
            :aria-label="field.label"
            class="min-w-32"
            @update:model-value="filters = { ...filters, [field.name]: $event as string }"
          />
          <USelect
            v-for="column in pluginColumns.filter(candidate => candidate.filter)"
            :key="columnKey(column)"
            :model-value="columnFilters[columnKey(column)] ?? 'any'"
            :items="columnFilterItems(column)"
            value-key="value"
            :aria-label="labelOf(column.filter!.label)"
            class="min-w-32"
            :data-testid="`entry-column-filter-${column.plugin}-${column.id}`"
            @update:model-value="columnFilters = { ...columnFilters, [columnKey(column)]: $event as string }"
          />
          <div
            v-for="field in ranged"
            :key="field.name"
            class="flex items-center gap-1"
            :data-testid="`range-${field.name}`"
          >
            <template v-if="field.kind === 'date'">
              <UInput
                type="date"
                :model-value="(ranges[field.name]?.from as string) ?? ''"
                :aria-label="t('entries.list.filters.from', { name: field.label })"
                class="w-36"
                @update:model-value="setRange(field.name, 'from', $event as string)"
              />
              <span class="text-muted">–</span>
              <UInput
                type="date"
                :model-value="(ranges[field.name]?.to as string) ?? ''"
                :aria-label="t('entries.list.filters.to', { name: field.label })"
                class="w-36"
                @update:model-value="setRange(field.name, 'to', $event as string)"
              />
            </template>
            <template v-else>
              <UInputNumber
                :model-value="(ranges[field.name]?.from as number | undefined) ?? undefined"
                :placeholder="t('entries.list.filters.min')"
                :aria-label="t('entries.list.filters.atLeast', { name: field.label })"
                :step="field.kind === 'money' ? 0.01 : undefined"
                class="w-28"
                @update:model-value="setRange(field.name, 'from', $event)"
              />
              <span class="text-muted">–</span>
              <UInputNumber
                :model-value="(ranges[field.name]?.to as number | undefined) ?? undefined"
                :placeholder="t('entries.list.filters.max')"
                :aria-label="t('entries.list.filters.atMost', { name: field.label })"
                :step="field.kind === 'money' ? 0.01 : undefined"
                class="w-28"
                @update:model-value="setRange(field.name, 'to', $event)"
              />
            </template>
          </div>
        </template>
        <template #right>
          <UDropdownMenu v-if="selected.length" :items="bulkActions">
            <UButton
              color="neutral"
              variant="outline"
              :label="t('entries.list.selected', { count: selected.length })"
              trailing-icon="i-lucide-chevron-down"
            />
          </UDropdownMenu>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable
        v-else
        v-model:row-selection="rowSelection"
        :data="data.items"
        :columns="columns"
        :loading="loading"
        :get-row-id="(row: Entry) => row.id"
        class="cursor-pointer"
        @select="(_e: Event, row: { original: Entry }) => navigateTo(`/collections/${collection?.slug}/${row.original.id}`)"
      >
        <template #loading>
          <ListLoading />
        </template>
        <template #empty>
          <ListEmpty
            :icon="collection?.admin?.icon ?? 'i-lucide-database'"
            :title="hasQuery ? t('entries.list.empty.noMatches') : t('entries.list.empty.none', { name: collection?.labels.plural.toLowerCase() })"
            :description="hasQuery ? t('entries.list.empty.tryAnother') : undefined"
          >
            <UButton
              v-if="hasQuery"
              :label="t('common.list.clearFilters')"
              color="neutral"
              variant="outline"
              @click="search = ''; status = 'any'; filters = {}; columnFilters = {}"
            />
          </ListEmpty>
        </template>
      </UTable>
      <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />
    </template>
  </UDashboardPanel>
</template>
