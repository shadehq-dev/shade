<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { Entry, EntryFilter } from '../../../../shared/entries'
import type { FieldDescriptor } from '../../../../shared/fields'
import type { Paginated } from '../../../../../../platform/common'

/**
 * Generic list screen for a collection. Singletons go straight to their edit screen.
 * - GET /api/collections/:slug with search (title field), status, `where` built from the filterable list
 *   columns (select → dropdown, toggle → yes/no), sort by clicking a column header, pagination.
 * - Cells formatted per field kind (select labels, dates, toggles, links, relations by id count).
 * - Bulk publish / unpublish / delete, each respecting can().
 */
const route = useRoute()
const { bySlug } = useCollections()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()

const collection = computed(() => bySlug.get(String(route.params.slug)))
if (!collection.value) throw createError({ statusCode: 404, statusMessage: 'Unknown collection' })
if (collection.value.singleton) await navigateTo(`/collections/${collection.value.slug}/singleton`, { replace: true })
const slug = computed(() => collection.value!.slug)
const drafts = computed(() => collection.value?.drafts !== false)

useSeoMeta({ title: () => collection.value?.labels.plural ?? 'Collection' })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UCheckbox = resolveComponent('UCheckbox')

const verb = (v: 'create' | 'publish' | 'delete') => can(`collections.${slug.value}.${v}` as never)
const canCreate = computed(() => verb('create'))

const titleField = computed(() => collection.value?.titleField ?? collection.value?.fields.find(f => f.kind === 'text')?.name)
const listColumns = computed(() => collection.value?.admin?.listColumns ?? [titleField.value ?? 'id', ...(drafts.value ? ['status'] : []), 'updatedAt'])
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

const where = computed<EntryFilter | undefined>(() => {
  const out: EntryFilter = {}
  for (const field of filterable.value) {
    const value = filters.value[field.name]
    if (value === undefined || value === 'any') continue
    out[field.name] = { eq: field.kind === 'toggle' ? value === 'yes' : value }
  }
  return Object.keys(out).length ? out : undefined
})

watch([debouncedSearch, status, where], () => {
  page.value = 1
})

const { data, status: fetchStatus, refresh } = useFetch<Paginated<Entry>>(() => `/api/collections/${slug.value}`, {
  query: computed(() => ({
    page: page.value,
    sort: sort.value,
    status: status.value,
    ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}),
    ...(where.value ? { where: JSON.stringify(where.value) } : {})
  })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})
const loading = computed(() => fetchStatus.value === 'pending')

function toggleSort(key: string) {
  sort.value = sort.value === key ? `-${key}` : sort.value === `-${key}` ? key : key === 'updatedAt' ? '-updatedAt' : key
}

// ─── cells ───────────────────────────────────────────────────────────────────────────────────────

function format(field: FieldDescriptor | undefined, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  switch (field?.kind) {
    case 'select':
      return field.options.find(option => option.value === value)?.label ?? String(value)
    case 'toggle':
      return value ? 'Yes' : 'No'
    case 'date':
      return field.time ? new Date(String(value)).toLocaleString() : new Date(`${value}T00:00:00`).toLocaleDateString()
    case 'number':
      return Number(value).toLocaleString()
    case 'link': {
      const link = value as { kind: string, url?: string }
      return link.kind === 'url' ? link.url ?? '—' : 'Page link'
    }
    case 'relation':
      return Array.isArray(value) ? `${value.length} linked` : 'Linked'
    case 'image':
    case 'file':
      return 'Attached'
    case 'repeater':
      return `${(value as unknown[]).length} item${(value as unknown[]).length === 1 ? '' : 's'}`
    case 'richtext':
    case 'blocks':
    case 'group':
      return '…'
    default:
      return String(value)
  }
}

const SORTABLE_KINDS = new Set(['text', 'textarea', 'email', 'url', 'slug', 'number', 'date', 'select', 'toggle'])

const sortHeader = (label: string, key: string) => () => h(UButton, {
  color: 'neutral',
  variant: 'ghost',
  label,
  class: '-mx-2.5',
  trailingIcon: sort.value === key ? 'i-lucide-arrow-up' : sort.value === `-${key}` ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up-down',
  onClick: () => toggleSort(key)
})

const columns = computed<TableColumn<Entry>[]>(() => [
  {
    id: 'select',
    header: ({ table }) => h(UCheckbox, {
      'modelValue': table.getIsSomePageRowsSelected() ? 'indeterminate' : table.getIsAllPageRowsSelected(),
      'onUpdate:modelValue': (value: boolean | 'indeterminate') => table.toggleAllPageRowsSelected(!!value),
      'ariaLabel': 'Select all'
    }),
    cell: ({ row }) => h(UCheckbox, {
      'modelValue': row.getIsSelected(),
      'onUpdate:modelValue': (value: boolean | 'indeterminate') => row.toggleSelected(!!value),
      'ariaLabel': 'Select row',
      'onClick': (event: Event) => event.stopPropagation()
    })
  },
  ...listColumns.value.map((name): TableColumn<Entry> => {
    if (name === 'status') {
      return {
        id: 'status',
        header: 'Status',
        cell: ({ row }) => h('div', { class: 'flex items-center gap-1.5' }, [
          h(UBadge, { variant: 'subtle', color: row.original.meta.status === 'published' ? 'success' : 'neutral', class: 'capitalize' }, () => row.original.meta.status),
          row.original.meta.status === 'published' && row.original.meta.hasUnpublishedChanges
            ? h(UBadge, { variant: 'outline', color: 'warning' }, () => 'Changes')
            : null
        ])
      }
    }
    if (name === 'updatedAt' || name === 'createdAt' || name === 'publishedAt') {
      const label = name === 'updatedAt' ? 'Updated' : name === 'createdAt' ? 'Created' : 'Published'
      return {
        id: name,
        header: sortHeader(label, name),
        cell: ({ row }) => {
          const value = row.original.meta[name]
          return value ? h('span', { title: new Date(value).toLocaleString() }, timeAgo(value)) : '—'
        }
      }
    }
    const field = fieldOf(name)
    const isTitle = name === titleField.value
    return {
      id: name,
      header: field && SORTABLE_KINDS.has(field.kind) ? sortHeader(field.label, name) : field?.label ?? name,
      cell: ({ row }) => {
        const text = format(field, row.original.data[name])
        return isTitle ? h('span', { class: 'font-medium text-highlighted' }, text === '—' ? 'Untitled' : text) : text
      }
    }
  })
])

// ─── bulk actions ────────────────────────────────────────────────────────────────────────────────

const selected = computed(() => data.value.items.filter(item => rowSelection.value[item.id]))
const label = (count: number) => `${count} ${count === 1 ? collection.value!.labels.singular.toLowerCase() : collection.value!.labels.plural.toLowerCase()}`

/** Plain `string` (not a template literal type), so Nuxt's typed-route inference stays shallow. */
const entryUrl = (id: string, action = ''): string => `/api/collections/${slug.value}/${id}${action}`
const post = (url: string, body?: object) => $fetch<unknown>(url, { method: 'POST', ...(body ? { body } : {}) })

async function bulk(verbLabel: string, items: Entry[], action: (entry: Entry) => Promise<unknown>) {
  let done = 0
  for (const item of items) {
    try {
      await action(item)
      done++
    } catch (error) {
      toast.add({ title: `Could not ${verbLabel.toLowerCase()} one item`, description: apiErrorMessage(error), color: 'error' })
    }
  }
  if (done) toast.add({ title: `${verbLabel} ${label(done)}`, color: done === items.length ? 'success' : 'warning' })
  rowSelection.value = {}
  await refresh()
}

const bulkActions = computed<DropdownMenuItem[]>(() => [
  ...(drafts.value
    ? [
        {
          label: 'Publish',
          icon: 'i-lucide-upload',
          disabled: !verb('publish'),
          onSelect: () => bulk('Published', selected.value, entry => post(entryUrl(entry.id, '/publish'), {}))
        },
        {
          label: 'Unpublish',
          icon: 'i-lucide-eye-off',
          disabled: !verb('publish'),
          onSelect: async () => {
            const items = selected.value.filter(item => item.meta.status === 'published')
            if (items.length && await confirm({ title: `Unpublish ${label(items.length)}?`, confirmLabel: 'Unpublish' })) {
              await bulk('Unpublished', items, entry => post(entryUrl(entry.id, '/unpublish')))
            }
          }
        },
        { type: 'separator' as const }
      ]
    : []),
  {
    label: 'Delete',
    icon: 'i-lucide-trash',
    color: 'error',
    disabled: !verb('delete'),
    onSelect: async () => {
      const items = selected.value
      const ok = await confirm({
        title: `Delete ${label(items.length)}?`,
        description: 'Items that are still referenced elsewhere are skipped. This cannot be undone.',
        confirmLabel: 'Delete',
        danger: true
      })
      if (ok) await bulk('Deleted', items, entry => $fetch<unknown>(entryUrl(entry.id), { method: 'DELETE' }))
    }
  }
])

const statusItems = [
  { label: 'Any status', value: 'any' },
  { label: 'Published', value: 'published' },
  { label: 'Draft', value: 'draft' }
]
const filterItems = (field: FieldDescriptor) => [
  { label: `Any ${field.label.toLowerCase()}`, value: 'any' },
  ...(field.kind === 'select'
    ? field.options.map(option => ({ label: option.label, value: option.value }))
    : [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }])
]
const hasQuery = computed(() => !!debouncedSearch.value || status.value !== 'any' || !!where.value)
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
            v-if="canCreate"
            :label="`New ${collection?.labels.singular.toLowerCase()}`"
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
            :placeholder="titleField ? 'Search…' : 'Search is unavailable'"
            :disabled="!titleField"
            class="-ms-1 max-w-sm"
          />
          <USelect
            v-if="drafts"
            v-model="status"
            :items="statusItems"
            value-key="value"
            class="min-w-32"
          />
          <USelect
            v-for="field in filterable"
            :key="field.name"
            :model-value="filters[field.name] ?? 'any'"
            :items="filterItems(field)"
            value-key="value"
            class="min-w-32"
            @update:model-value="filters = { ...filters, [field.name]: $event as string }"
          />
        </template>
        <template #right>
          <UDropdownMenu v-if="selected.length" :items="bulkActions">
            <UButton
              color="neutral"
              variant="outline"
              :label="`${selected.length} selected`"
              trailing-icon="i-lucide-chevron-down"
            />
          </UDropdownMenu>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <UTable
        v-model:row-selection="rowSelection"
        :data="data.items"
        :columns="columns"
        :loading="loading"
        :get-row-id="(row: Entry) => row.id"
        class="cursor-pointer"
        @select="(_e: Event, row: { original: Entry }) => navigateTo(`/collections/${collection?.slug}/${row.original.id}`)"
      />
      <UEmpty
        v-if="!loading && !data.items.length"
        :icon="collection?.admin?.icon ?? 'i-lucide-database'"
        :title="hasQuery ? 'Nothing matches' : `No ${collection?.labels.plural.toLowerCase()} yet`"
        :description="hasQuery ? 'Try another search or filter.' : undefined"
      />
      <div class="flex justify-end">
        <UPagination v-model:page="page" :items-per-page="data.perPage" :total="data.total" />
      </div>
    </template>
  </UDashboardPanel>
</template>
