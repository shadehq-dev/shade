<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { PageStatus, PageSummary } from '../../../shared/pages'
import type { Paginated } from '../../../../../platform/common'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'collections.pages.read' })

const { t, locale } = useI18n()

useSeoMeta({ title: () => t('pages.title') })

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
/** A status, or `changed`: published pages with edits that are not live yet (`hasUnpublishedChanges`). */
const status = ref<PageStatus | 'all' | 'changed'>('all')
const page = ref(1)
const sort = ref<SortColumn>('updatedAt')
const order = ref<'asc' | 'desc'>('desc')
const rowSelection = ref<Record<string, boolean>>({})
watch([debouncedSearch, status], () => {
  page.value = 1
})

const { data, status: fetchStatus, error, refresh } = useFetch<Paginated<PageSummary>>('/api/pages', {
  query: computed(() => ({
    page: page.value,
    sort: sort.value,
    order: order.value,
    ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}),
    ...(status.value === 'changed' ? { status: 'published', hasUnpublishedChanges: 'true' } : status.value !== 'all' ? { status: status.value } : {})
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

const statusFilter = computed(() => [
  { label: t('pages.list.filter.all'), value: 'all' },
  { label: t('pages.list.filter.published'), value: 'published' },
  { label: t('pages.list.filter.draft'), value: 'draft' },
  { label: t('pages.list.filter.changed'), value: 'changed' }
])

// The live URL needs the site URL, which every editor may read (decision 15). The list is in the default language,
// which has no prefix.
const { data: settings } = useFetch<{ siteUrl: string }>('/api/settings/public', { default: () => ({ siteUrl: '' }) })
const liveUrl = (summary: PageSummary) => `${settings.value.siteUrl.replace(/\/+$/, '')}/${summary.slug}`
/** The not-found page and item templates have no address of their own on the site. */
const hasOwnAddress = (summary: PageSummary) => !summary.template && summary.slug !== '404'

async function publish(summary: PageSummary): Promise<boolean> {
  try {
    await $fetch(`/api/pages/${summary.id}/publish`, { method: 'POST', body: {} })
    return true
  } catch (error) {
    const issues = apiErrorOf(error)?.issues?.map(issue => issue.message).slice(0, 3).join(' · ')
    toast.add({ title: t('pages.list.publishFailed', { title: summary.title }), description: issues || apiErrorMessage(error), color: 'error' })
    return false
  }
}

async function unpublish(summary: PageSummary): Promise<boolean> {
  try {
    await $fetch(`/api/pages/${summary.id}/unpublish`, { method: 'POST' })
    return true
  } catch (error) {
    toast.add({ title: t('pages.list.unpublish.failed', { title: summary.title }), description: apiErrorMessage(error), color: 'error' })
    return false
  }
}

async function remove(summary: PageSummary): Promise<boolean> {
  try {
    await $fetch(`/api/pages/${summary.id}`, { method: 'DELETE' })
    return true
  } catch (error) {
    // A CONFLICT names the pages, navigation or footer that still link here.
    toast.add({ title: t('pages.list.delete.failed', { title: summary.title }), description: apiErrorMessage(error), color: 'error' })
    return false
  }
}

function rowActions(summary: PageSummary): DropdownMenuItem[] {
  return [
    { label: t('common.actions.edit'), icon: 'i-lucide-pencil', to: `/pages/${summary.id}` },
    {
      label: t('pages.list.actions.viewOnSite'),
      icon: 'i-lucide-external-link',
      disabled: summary.status !== 'published' || !settings.value.siteUrl || !hasOwnAddress(summary),
      onSelect: () => void window.open(liveUrl(summary), '_blank', 'noopener')
    },
    {
      label: t('pages.list.actions.unpublish'),
      icon: 'i-lucide-eye-off',
      disabled: !can('collections.pages.publish') || summary.status !== 'published',
      onSelect: async () => {
        const ok = await confirm({
          title: t('pages.list.unpublish.confirmTitle', { title: summary.title }),
          description: t('pages.list.unpublish.confirmDescription'),
          confirmLabel: t('pages.list.actions.unpublish'),
          danger: true
        })
        if (ok && await unpublish(summary)) {
          toast.add({ title: t('pages.list.unpublish.done', { title: summary.title }), color: 'success' })
          await refresh()
        }
      }
    },
    { type: 'separator' },
    {
      label: t('common.actions.delete'),
      icon: 'i-lucide-trash',
      color: 'error',
      disabled: !can('collections.pages.delete'),
      onSelect: async () => {
        const ok = await confirm({
          title: t('pages.list.delete.confirmTitle', { title: summary.title }),
          description: t('pages.list.delete.confirmDescription'),
          confirmLabel: t('common.actions.delete'),
          danger: true
        })
        if (ok && await remove(summary)) {
          toast.add({ title: t('pages.list.delete.done', { title: summary.title }), color: 'success' })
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

const columns = computed<TableColumn<PageSummary>[]>(() => [
  {
    id: 'select',
    header: ({ table }) => h(UCheckbox, {
      'modelValue': table.getIsSomePageRowsSelected() ? 'indeterminate' : table.getIsAllPageRowsSelected(),
      'onUpdate:modelValue': (value: boolean | 'indeterminate') => table.toggleAllPageRowsSelected(!!value),
      'aria-label': t('pages.list.columns.selectAll')
    }),
    cell: ({ row }) => h(UCheckbox, {
      'modelValue': row.getIsSelected(),
      'onUpdate:modelValue': (value: boolean | 'indeterminate') => row.toggleSelected(!!value),
      'aria-label': t('pages.list.columns.selectRow')
    })
  },
  {
    accessorKey: 'title',
    header: sortHeader(t('pages.list.columns.title'), 'title'),
    cell: ({ row }) => h('div', undefined, [
      h(resolveComponent('NuxtLink'), { to: `/pages/${row.original.id}`, class: 'font-medium text-highlighted hover:underline' }, () => row.original.title || t('pages.untitled')),
      h('p', { class: 'text-muted' }, `/${row.original.slug}`)
    ])
  },
  {
    accessorKey: 'status',
    header: t('pages.list.columns.status'),
    cell: ({ row }) => h('div', { class: 'flex items-center gap-1.5' }, [
      h(UBadge, { variant: 'subtle', color: row.original.status === 'published' ? 'success' : 'neutral', class: 'capitalize' }, () => row.original.status === 'published' ? t('pages.list.status.published') : t('pages.list.status.draft')),
      row.original.hasUnpublishedChanges && row.original.status === 'published'
        ? h(UBadge, { variant: 'outline', color: 'warning' }, () => t('pages.list.status.changes'))
        : null
    ])
  },
  {
    accessorKey: 'updatedAt',
    header: sortHeader(t('pages.list.columns.updated'), 'updatedAt'),
    cell: ({ row }) => h('span', { title: new Date(row.original.updatedAt).toLocaleString(locale.value) }, timeAgo(row.original.updatedAt))
  },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'text-right' }, h(UDropdownMenu, { items: rowActions(row.original), content: { align: 'end' } }, () =>
      h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'aria-label': `${t('common.actions.more')}: ${row.original.title}` })
    ))
  }
])

const selected = computed(() => data.value.items.filter(item => rowSelection.value[item.id]))
const selectedCount = computed(() => selected.value.length)

/** Runs `action` over pages one by one (each reports its own error), then reports the total. */
async function bulk(message: (done: number, total: number) => string, action: (summary: PageSummary) => Promise<boolean>, items: PageSummary[]) {
  let done = 0
  for (const item of items) {
    if (await action(item)) done++
  }
  if (done) {
    toast.add({ title: message(done, items.length), color: done === items.length ? 'success' : 'warning' })
  }
  rowSelection.value = {}
  await refresh()
}

const bulkActions = computed<DropdownMenuItem[]>(() => [
  {
    label: t('pages.list.actions.publish'),
    icon: 'i-lucide-upload',
    disabled: !can('collections.pages.publish'),
    onSelect: () => bulk((done, total) => t('pages.list.bulk.published', { done, total }, total), publish, selected.value)
  },
  {
    label: t('pages.list.actions.unpublish'),
    icon: 'i-lucide-eye-off',
    disabled: !can('collections.pages.publish'),
    onSelect: async () => {
      const items = selected.value.filter(item => item.status === 'published')
      if (!items.length) {
        toast.add({ title: t('pages.list.bulk.noneSelectedPublished') })
        return
      }
      if (await confirm({ title: t('pages.list.bulk.unpublishTitle', { count: items.length }, items.length), confirmLabel: t('pages.list.actions.unpublish'), danger: true })) {
        await bulk((done, total) => t('pages.list.bulk.unpublished', { done, total }, total), unpublish, items)
      }
    }
  },
  { type: 'separator' },
  {
    label: t('common.actions.delete'),
    icon: 'i-lucide-trash',
    color: 'error',
    disabled: !can('collections.pages.delete'),
    onSelect: async () => {
      const items = selected.value
      const ok = await confirm({
        title: t('pages.list.bulk.deleteTitle', { count: items.length }, items.length),
        description: t('pages.list.bulk.deleteDescription'),
        confirmLabel: t('common.actions.delete'),
        danger: true
      })
      if (ok) await bulk((done, total) => t('pages.list.bulk.deleted', { done, total }, total), remove, items)
    }
  }
])

const createOpen = ref(false)
</script>

<template>
  <UDashboardPanel id="pages">
    <template #header>
      <UDashboardNavbar :title="t('pages.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('collections.pages.create')"
            :label="t('pages.list.newPage')"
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
            :placeholder="t('pages.list.searchPlaceholder')"
            :aria-label="t('pages.list.searchPlaceholder')"
            class="-ms-1 max-w-sm"
          />
          <USelect
            v-model="status"
            :items="statusFilter"
            value-key="value"
            :aria-label="t('pages.list.columns.status')"
            class="min-w-32"
          />
        </template>
        <template #right>
          <UDropdownMenu v-if="selectedCount" :items="bulkActions">
            <UButton
              color="neutral"
              variant="outline"
              :label="t('pages.list.selected', { count: selectedCount })"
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
        :get-row-id="(row: PageSummary) => row.id"
      >
        <template #loading>
          <ListLoading />
        </template>
        <template #empty>
          <ListEmpty
            icon="i-lucide-file-text"
            :title="search || status !== 'all' ? t('pages.list.empty.filteredTitle') : t('pages.list.empty.title')"
            :description="search || status !== 'all' ? t('pages.list.empty.filteredDescription') : t('pages.list.empty.description')"
          />
        </template>
      </UTable>
      <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />
      <EditorCreatePageModal v-model:open="createOpen" />
    </template>
  </UDashboardPanel>
</template>
