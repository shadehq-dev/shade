<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { PageStatus, PageSummary } from '../../../shared/pages'
import type { Paginated } from '../../../../../platform/common'

useSeoMeta({ title: 'Pages' })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UCheckbox = resolveComponent('UCheckbox')
const UDropdownMenu = resolveComponent('UDropdownMenu')

const can = useCan()
const toast = useToast()
const confirm = useConfirm()

type SortColumn = 'updatedAt' | 'title' | 'slug'

const search = ref('')
const debouncedSearch = refDebounced(search, 300)
const status = ref<PageStatus | 'all'>('all')
const page = ref(1)
const sort = ref<SortColumn>('updatedAt')
const order = ref<'asc' | 'desc'>('desc')
const rowSelection = ref<Record<string, boolean>>({})
watch([debouncedSearch, status], () => {
  page.value = 1
})

const { data, status: fetchStatus, refresh } = useFetch<Paginated<PageSummary>>('/api/pages', {
  query: computed(() => ({
    page: page.value,
    sort: sort.value,
    order: order.value,
    ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}),
    ...(status.value !== 'all' ? { status: status.value } : {})
  })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})
const loading = computed(() => fetchStatus.value === 'pending')

function toggleSort(column: SortColumn) {
  if (sort.value === column) {
    order.value = order.value === 'asc' ? 'desc' : 'asc'
  } else {
    sort.value = column
    order.value = column === 'updatedAt' ? 'desc' : 'asc'
  }
}

const statusFilter = [
  { label: 'All', value: 'all' },
  { label: 'Published', value: 'published' },
  { label: 'Draft', value: 'draft' }
]

// The live URL needs the site URL; editors without `settings.read` simply get no "View on site".
const { data: settings } = useFetch<{ siteUrl: string }>('/api/settings', {
  default: () => ({ siteUrl: '' }),
  immediate: can('settings.read')
})
const liveUrl = (summary: PageSummary) => `${settings.value.siteUrl}/${summary.slug}`

async function publish(summary: PageSummary): Promise<boolean> {
  try {
    await $fetch(`/api/pages/${summary.id}/publish`, { method: 'POST', body: {} })
    return true
  } catch (error) {
    const issues = apiErrorOf(error)?.issues?.map(issue => issue.message).slice(0, 3).join(' · ')
    toast.add({ title: `Could not publish "${summary.title}"`, description: issues || apiErrorMessage(error), color: 'error' })
    return false
  }
}

async function unpublish(summary: PageSummary): Promise<boolean> {
  try {
    await $fetch(`/api/pages/${summary.id}/unpublish`, { method: 'POST' })
    return true
  } catch (error) {
    toast.add({ title: `Could not unpublish "${summary.title}"`, description: apiErrorMessage(error), color: 'error' })
    return false
  }
}

async function remove(summary: PageSummary): Promise<boolean> {
  try {
    await $fetch(`/api/pages/${summary.id}`, { method: 'DELETE' })
    return true
  } catch (error) {
    // A CONFLICT names the pages, navigation or footer that still link here.
    toast.add({ title: `Could not delete "${summary.title}"`, description: apiErrorMessage(error), color: 'error' })
    return false
  }
}

function rowActions(summary: PageSummary): DropdownMenuItem[] {
  return [
    { label: 'Edit', icon: 'i-lucide-pencil', to: `/pages/${summary.id}` },
    {
      label: 'View on site',
      icon: 'i-lucide-external-link',
      disabled: summary.status !== 'published' || !settings.value.siteUrl,
      onSelect: () => void window.open(liveUrl(summary), '_blank', 'noopener')
    },
    {
      label: 'Unpublish',
      icon: 'i-lucide-eye-off',
      disabled: !can('pages.publish') || summary.status !== 'published',
      onSelect: async () => {
        const ok = await confirm({
          title: `Unpublish "${summary.title}"?`,
          description: 'The page is taken off the site at the next rebuild. Its versions are kept.',
          confirmLabel: 'Unpublish'
        })
        if (ok && await unpublish(summary)) {
          toast.add({ title: `"${summary.title}" unpublished`, color: 'success' })
          await refresh()
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Delete',
      icon: 'i-lucide-trash',
      color: 'error',
      disabled: !can('pages.delete'),
      onSelect: async () => {
        const ok = await confirm({
          title: `Delete "${summary.title}"?`,
          description: 'The page and its whole history are deleted. This cannot be undone.',
          confirmLabel: 'Delete',
          danger: true
        })
        if (ok && await remove(summary)) {
          toast.add({ title: `"${summary.title}" deleted`, color: 'success' })
          await refresh()
        }
      }
    }
  ]
}

const sortHeader = (label: string, column: SortColumn) => () => h(UButton, {
  color: 'neutral',
  variant: 'ghost',
  label,
  class: '-mx-2.5',
  trailingIcon: sort.value === column ? (order.value === 'asc' ? 'i-lucide-arrow-up' : 'i-lucide-arrow-down') : 'i-lucide-arrow-up-down',
  onClick: () => toggleSort(column)
})

const columns: TableColumn<PageSummary>[] = [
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
      'ariaLabel': 'Select row'
    })
  },
  {
    accessorKey: 'title',
    header: sortHeader('Title', 'title'),
    cell: ({ row }) => h('div', undefined, [
      h(resolveComponent('NuxtLink'), { to: `/pages/${row.original.id}`, class: 'font-medium text-highlighted hover:underline' }, () => row.original.title || 'Untitled'),
      h('p', { class: 'text-muted' }, `/${row.original.slug}`)
    ])
  },
  {
    accessorKey: 'status',
    header: 'Status',
    cell: ({ row }) => h('div', { class: 'flex items-center gap-1.5' }, [
      h(UBadge, { variant: 'subtle', color: row.original.status === 'published' ? 'success' : 'neutral', class: 'capitalize' }, () => row.original.status),
      row.original.hasUnpublishedChanges && row.original.status === 'published'
        ? h(UBadge, { variant: 'outline', color: 'warning' }, () => 'Changes')
        : null
    ])
  },
  {
    accessorKey: 'updatedAt',
    header: sortHeader('Updated', 'updatedAt'),
    cell: ({ row }) => h('span', { title: new Date(row.original.updatedAt).toLocaleString() }, timeAgo(row.original.updatedAt))
  },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'text-right' }, h(UDropdownMenu, { items: rowActions(row.original), content: { align: 'end' } }, () =>
      h(UButton, { icon: 'i-lucide-ellipsis-vertical', color: 'neutral', variant: 'ghost', ariaLabel: 'Actions' })
    ))
  }
]

const selected = computed(() => data.value.items.filter(item => rowSelection.value[item.id]))
const selectedCount = computed(() => selected.value.length)

/** Runs `action` over pages one by one (each reports its own error), then reports the total. */
async function bulk(verb: string, action: (summary: PageSummary) => Promise<boolean>, items: PageSummary[]) {
  let done = 0
  for (const item of items) {
    if (await action(item)) done++
  }
  if (done) {
    toast.add({ title: `${verb} ${done} of ${items.length} page${items.length === 1 ? '' : 's'}`, color: done === items.length ? 'success' : 'warning' })
  }
  rowSelection.value = {}
  await refresh()
}

const plural = (count: number) => `${count} page${count === 1 ? '' : 's'}`

const bulkActions = computed<DropdownMenuItem[]>(() => [
  {
    label: 'Publish',
    icon: 'i-lucide-upload',
    disabled: !can('pages.publish'),
    onSelect: () => bulk('Published', publish, selected.value)
  },
  {
    label: 'Unpublish',
    icon: 'i-lucide-eye-off',
    disabled: !can('pages.publish'),
    onSelect: async () => {
      const items = selected.value.filter(item => item.status === 'published')
      if (!items.length) {
        toast.add({ title: 'None of the selected pages are published' })
        return
      }
      if (await confirm({ title: `Unpublish ${plural(items.length)}?`, confirmLabel: 'Unpublish' })) {
        await bulk('Unpublished', unpublish, items)
      }
    }
  },
  { type: 'separator' },
  {
    label: 'Delete',
    icon: 'i-lucide-trash',
    color: 'error',
    disabled: !can('pages.delete'),
    onSelect: async () => {
      const items = selected.value
      const ok = await confirm({
        title: `Delete ${plural(items.length)}?`,
        description: 'Pages that are still linked from other pages, the navigation or the footer are skipped. This cannot be undone.',
        confirmLabel: 'Delete',
        danger: true
      })
      if (ok) await bulk('Deleted', remove, items)
    }
  }
])

const createOpen = ref(false)
</script>

<template>
  <UDashboardPanel id="pages">
    <template #header>
      <UDashboardNavbar title="Pages">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('pages.create')"
            label="New page"
            icon="i-lucide-plus"
            @click="createOpen = true"
          />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            placeholder="Search title or slug…"
            class="-ms-1 max-w-sm"
          />
          <USelect
            v-model="status"
            :items="statusFilter"
            value-key="value"
            class="min-w-32"
          />
        </template>
        <template #right>
          <UDropdownMenu v-if="selectedCount" :items="bulkActions">
            <UButton
              color="neutral"
              variant="outline"
              :label="`${selectedCount} selected`"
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
        :get-row-id="(row: PageSummary) => row.id"
      />
      <UEmpty
        v-if="!loading && !data.items.length"
        icon="i-lucide-file-text"
        :title="search || status !== 'all' ? 'No pages match' : 'No pages yet'"
        :description="search || status !== 'all' ? 'Try another search or filter.' : 'Create the first page of the site.'"
      />
      <div class="flex justify-end">
        <UPagination v-model:page="page" :items-per-page="data.perPage" :total="data.total" />
      </div>
      <EditorCreatePageModal v-model:open="createOpen" />
    </template>
  </UDashboardPanel>
</template>
