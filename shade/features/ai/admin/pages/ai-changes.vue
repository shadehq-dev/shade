<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { AiChange } from '../../../pages/shared/pages'
import type { Paginated } from '../../../../platform/common'

useSeoMeta({ title: 'AI changes' })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')

const pendingOnly = ref(true)
const page = ref(1)

// TODO(06-mcp): useFetch<Paginated<AiChange>>('/api/ai-changes', { query: { pendingOnly, page } }).
const data = ref<Paginated<AiChange>>({ items: [], total: 0, page: 1, perPage: 20 })

const diffOpen = ref(false)
const diffChange = ref<AiChange | null>(null)

function rowActions(change: AiChange): DropdownMenuItem[] {
  return [
    { label: 'Open in editor', icon: 'i-lucide-pencil', to: `/pages/${change.pageId}` },
    {
      label: 'View changes',
      icon: 'i-lucide-git-compare',
      onSelect: () => {
        diffChange.value = change
        diffOpen.value = true
      }
    },
    { type: 'separator' },
    // TODO(06-mcp): confirm → POST /api/ai-changes/:versionId/revert; refresh. Disabled without previousVersionId.
    { label: 'Revert', icon: 'i-lucide-undo-2', color: 'error', disabled: !change.previousVersionId }
  ]
}

const columns: TableColumn<AiChange>[] = [
  {
    accessorKey: 'pageTitle',
    header: 'Page',
    cell: ({ row }) => h(resolveComponent('NuxtLink'), { to: `/pages/${row.original.pageId}`, class: 'font-medium text-highlighted hover:underline' }, () => row.original.pageTitle)
  },
  { accessorKey: 'authorName', header: 'AI user' },
  { accessorKey: 'note', header: 'Note', cell: ({ row }) => row.original.note ?? '—' },
  // TODO(06-mcp): relative time
  { accessorKey: 'createdAt', header: 'When' },
  {
    id: 'state',
    header: 'State',
    cell: ({ row }) => row.original.isPublished
      ? h(UBadge, { color: 'success', variant: 'subtle' }, () => 'Published')
      : row.original.isLatest
        ? h(UBadge, { color: 'warning', variant: 'subtle' }, () => 'Awaiting review')
        : h(UBadge, { color: 'neutral', variant: 'subtle' }, () => 'Superseded')
  },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'text-right' }, h(UDropdownMenu, { items: rowActions(row.original), content: { align: 'end' } }, () =>
      h(UButton, { icon: 'i-lucide-ellipsis-vertical', color: 'neutral', variant: 'ghost' })
    ))
  }
]
</script>

<template>
  <UDashboardPanel id="ai-changes">
    <template #header>
      <UDashboardNavbar title="AI changes">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <USwitch v-model="pendingOnly" label="Awaiting review only" />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <UTable :data="data.items" :columns="columns" />
      <div class="flex justify-end">
        <UPagination v-model:page="page" :items-per-page="data.perPage" :total="data.total" />
      </div>

      <USlideover v-model:open="diffOpen" title="Changes" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <!-- TODO(06-mcp): load both versions (GET /api/pages/:id/versions/:versionId) and show a block-level diff:
               added / removed / moved blocks and changed props (walkBlocks by id on both trees). -->
          <p class="text-sm text-muted">
            {{ diffChange?.pageTitle }}: comparing with the previous version.
          </p>
        </template>
      </USlideover>
    </template>
  </UDashboardPanel>
</template>
